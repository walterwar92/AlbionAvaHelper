using System.Buffers.Binary;

namespace AlbionSniffer.Photon;

/// <summary>
/// Photon Protocol16 deserializer.
/// 
/// Photon uses a custom binary protocol over UDP for real-time game communication.
/// The packet structure is:
///
///   [PeerID: 2 bytes] [CrcEnabled: 1 byte] [CommandCount: 1 byte]
///   [Timestamp: 4 bytes] [Challenge: 4 bytes]
///   [Commands...]
///
/// Each command has:
///   [CommandType: 1 byte] [ChannelId: 1 byte] [Flags: 1 byte]
///   [Reserved: 1 byte] [Length: 4 bytes] [ReliableSeqNum: 4 bytes]
///   [Payload...]
///
/// Command types we care about:
///   4 = SendReliable (operations/events)
///   7 = SendReliableFragment (fragmented large messages)
///
/// Inside the payload, Protocol16 serializes typed data:
///   MessageType byte (OperationRequest=2, OperationResponse=3, Event=4)
///   then key-value pairs with type markers.
/// </summary>
public class PhotonDecoder
{
    // Fragment reassembly buffers (keyed by sequence number)
    private readonly Dictionary<int, FragmentBuffer> _fragments = new();
    private long _debugSampleCounter = 0;
    
    /// <summary>Decoded message types from Photon protocol</summary>
    public enum MessageType : byte
    {
        OperationRequest = 2,
        OperationResponse = 3,
        EventData = 4
    }

    /// <summary>Photon command types in the protocol header</summary>
    private enum CommandType : byte
    {
        Acknowledge = 1,
        Connect = 2,
        VerifyConnect = 3,
        Disconnect = 4,
        SendReliable = 6,
        SendUnreliable = 7,
        SendFragment = 8,
        SendUnreliableProcessed = 11
    }

    /// <summary>Protocol16 data types</summary>
    private enum Protocol16Type : byte
    {
        Unknown = 0,
        Null = 42,
        Dictionary = 68,
        StringArray = 97,
        Byte = 98,
        Custom = 99,
        Double = 100,
        EventData = 101,
        Float = 102,
        Integer = 105,
        Hashtable = 104,
        Short = 107,
        Long = 108,
        IntArray = 110,
        Boolean = 111,
        OperationResponse = 112,
        OperationRequest = 113,
        String = 115,
        ByteArray = 120,
        Array = 121,
        ObjectArray = 122
    }

    /// <summary>
    /// A decoded Photon message containing type, opcode, and parameters.
    /// </summary>
    public class PhotonMessage
    {
        public MessageType Type { get; init; }
        public short OperationCode { get; init; }
        public Dictionary<byte, object?> Parameters { get; init; } = new();
    }

    /// <summary>
    /// Decode a raw UDP payload into zero or more Photon messages.
    /// </summary>
    public List<PhotonMessage> Decode(byte[] data)
    {
        var messages = new List<PhotonMessage>();

        if (data.Length < 12)
            return messages;

        try
        {
            // Read Photon header
            // [PeerID:2][CrcEnabled:1][CommandCount:1][Timestamp:4][Challenge:4]
            int offset = 0;
            // ushort peerId = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(offset)); 
            offset += 2;
            byte crcEnabled = data[offset++];
            byte commandCount = data[offset++];
            // uint timestamp = BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(offset));
            offset += 4;
            // uint challenge = BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(offset));
            offset += 4;

            // If CRC is enabled, the 4-byte CRC comes right after the 12-byte header
            if (crcEnabled != 0)
                offset += 4;

            // DEBUG: log every unique header we see (sample 1 in 20 to avoid spam)
            if (System.Threading.Interlocked.Increment(ref _debugSampleCounter) % 20 == 0)
                Console.Error.WriteLine($"[DEBUG Header] len={data.Length} crc={crcEnabled} cmdCount={commandCount} firstBytes={BitConverter.ToString(data, 0, Math.Min(16, data.Length))}");

            // Parse each command
            for (int i = 0; i < commandCount && offset < data.Length; i++)
            {
                if (offset + 12 > data.Length) break;

                var cmdType = (CommandType)data[offset];
                Console.Error.WriteLine($"[DEBUG Cmd] type={data[offset]}({cmdType}) len={BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 4))}");
                byte channelId = data[offset + 1];
                byte flags = data[offset + 2];
                // byte reserved = data[offset + 3];
                int cmdLength = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 4));
                int reliableSeqNum = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 8));

                if (cmdLength < 12 || offset + cmdLength > data.Length)
                {
                    offset += Math.Max(cmdLength, 12);
                    continue;
                }

                int payloadOffset = offset + 12;
                int payloadLength = cmdLength - 12;

                switch (cmdType)
                {
                    case CommandType.SendReliable:
                    case CommandType.SendUnreliable:
                    case CommandType.SendUnreliableProcessed:
                    {
                        // For unreliable commands, skip extra 4 bytes (unreliable seq num)
                        if (cmdType is CommandType.SendUnreliable or CommandType.SendUnreliableProcessed)
                        {
                            payloadOffset += 4;
                            payloadLength -= 4;
                        }

                        if (payloadLength > 0)
                        {
                            var msg = DeserializeMessage(data, payloadOffset, payloadLength);
                            if (msg != null)
                                messages.Add(msg);
                        }
                        break;
                    }

                    case CommandType.SendFragment:
                    {
                        // Fragment reassembly
                        if (payloadLength >= 20) // Fragment header is 20 bytes
                        {
                            var assembled = HandleFragment(data, payloadOffset, payloadLength, reliableSeqNum);
                            if (assembled != null)
                            {
                                var msg = DeserializeMessage(assembled, 0, assembled.Length);
                                if (msg != null)
                                    messages.Add(msg);
                            }
                        }
                        break;
                    }
                }

                offset += cmdLength;
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[PhotonDecoder] Decode error: {ex.Message}");
        }

        if (messages.Count > 0)
            Console.Error.WriteLine($"[DEBUG Photon] Decoded {messages.Count} msg(s) from {data.Length}b packet");

        return messages;
    }

    /// <summary>
    /// Handle fragmented commands — reassemble into complete message.
    /// </summary>
    private byte[]? HandleFragment(byte[] data, int offset, int length, int reliableSeqNum)
    {
        if (offset + 20 > data.Length) return null;

        int startSeqNum = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset));
        int fragmentCount = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 4));
        int totalLength = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 8));
        int fragmentNum = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 12));
        int fragmentOffset = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset + 16));

        int fragmentDataOffset = offset + 20;
        int fragmentDataLength = length - 20;

        if (fragmentDataLength <= 0 || totalLength > 1_000_000) // Sanity check
            return null;

        if (!_fragments.ContainsKey(startSeqNum))
        {
            _fragments[startSeqNum] = new FragmentBuffer(totalLength, fragmentCount);
        }

        var buffer = _fragments[startSeqNum];
        buffer.AddFragment(fragmentOffset, data, fragmentDataOffset, fragmentDataLength);
        buffer.ReceivedCount++;

        if (buffer.ReceivedCount >= buffer.ExpectedCount)
        {
            _fragments.Remove(startSeqNum);
            return buffer.GetAssembled();
        }

        // Clean up stale fragments (older than 30s)
        var staleKeys = _fragments
            .Where(kv => kv.Value.CreatedAt < DateTime.UtcNow.AddSeconds(-30))
            .Select(kv => kv.Key)
            .ToList();
        foreach (var key in staleKeys)
            _fragments.Remove(key);

        return null;
    }

    /// <summary>
    /// Deserialize a Photon message payload into a PhotonMessage.
    /// </summary>
    private PhotonMessage? DeserializeMessage(byte[] data, int offset, int length)
    {
        if (length < 2 || offset + 2 > data.Length) return null;

        try
        {
            // Protocol16 payload: [0xF3 magic: 1 byte][MessageType: 1 byte][content...]
            // The first byte is always 0xF3 — skip it to get the actual message type
            if (data[offset] != 0xF3)
            {
                Console.Error.WriteLine($"[DEBUG Msg] Unexpected magic byte: 0x{data[offset]:X2} at offset={offset}");
                return null;
            }

            byte messageTypeRaw = data[offset + 1];
            int readOffset = offset + 2;

            switch ((MessageType)messageTypeRaw)
            {
                case MessageType.OperationRequest:
                    return DeserializeOperationRequest(data, ref readOffset);

                case MessageType.OperationResponse:
                    return DeserializeOperationResponse(data, ref readOffset);

                case MessageType.EventData:
                    return DeserializeEventData(data, ref readOffset);

                default:
                    Console.Error.WriteLine($"[DEBUG Msg] Unknown message type: {messageTypeRaw} (0x{messageTypeRaw:X2})");
                    return null;
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[PhotonDecoder] Message deserialization error: {ex.Message}");
        }

        return null;
    }

    private PhotonMessage DeserializeOperationRequest(byte[] data, ref int offset)
    {
        byte opCode = data[offset++];
        var parameters = DeserializeParameterTable(data, ref offset);

        return new PhotonMessage
        {
            Type = MessageType.OperationRequest,
            OperationCode = opCode,
            Parameters = parameters
        };
    }

    private PhotonMessage DeserializeOperationResponse(byte[] data, ref int offset)
    {
        byte opCode = data[offset++];
        short returnCode = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
        offset += 2;

        // Debug message (string or null)
        var debugMsg = DeserializeValue(data, ref offset, (byte)Protocol16Type.String);
        var parameters = DeserializeParameterTable(data, ref offset);

        return new PhotonMessage
        {
            Type = MessageType.OperationResponse,
            OperationCode = opCode,
            Parameters = parameters
        };
    }

    private PhotonMessage DeserializeEventData(byte[] data, ref int offset)
    {
        byte eventCode = data[offset++];
        var parameters = DeserializeParameterTable(data, ref offset);

        return new PhotonMessage
        {
            Type = MessageType.EventData,
            OperationCode = eventCode,
            Parameters = parameters
        };
    }

    /// <summary>
    /// Read a Protocol16 parameter table: [count:short] then [key:byte][typeCode:byte][value...] pairs
    /// </summary>
    private Dictionary<byte, object?> DeserializeParameterTable(byte[] data, ref int offset)
    {
        var result = new Dictionary<byte, object?>();

        if (offset + 2 > data.Length) return result;

        short count = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
        offset += 2;

        for (int i = 0; i < count && offset < data.Length; i++)
        {
            byte key = data[offset++];
            if (offset >= data.Length) break;
            byte typeCode = data[offset++];

            try
            {
                var value = DeserializeValue(data, ref offset, typeCode);
                result[key] = value;
            }
            catch
            {
                break; // Bail on parse errors within parameter tables
            }
        }

        return result;
    }

    /// <summary>
    /// Deserialize a single Protocol16-typed value.
    /// </summary>
    private object? DeserializeValue(byte[] data, ref int offset, byte typeCode)
    {
        var type = (Protocol16Type)typeCode;

        switch (type)
        {
            case Protocol16Type.Null:
            case Protocol16Type.Unknown:
                return null;

            case Protocol16Type.Boolean:
                return data[offset++] != 0;

            case Protocol16Type.Byte:
                return data[offset++];

            case Protocol16Type.Short:
            {
                var val = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                return val;
            }

            case Protocol16Type.Integer:
            {
                var val = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset));
                offset += 4;
                return val;
            }

            case Protocol16Type.Long:
            {
                var val = BinaryPrimitives.ReadInt64BigEndian(data.AsSpan(offset));
                offset += 8;
                return val;
            }

            case Protocol16Type.Float:
            {
                var bits = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset));
                offset += 4;
                return BitConverter.Int32BitsToSingle(bits);
            }

            case Protocol16Type.Double:
            {
                var bits = BinaryPrimitives.ReadInt64BigEndian(data.AsSpan(offset));
                offset += 8;
                return BitConverter.Int64BitsToDouble(bits);
            }

            case Protocol16Type.String:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                if (len <= 0 || offset + len > data.Length) return "";
                var val = System.Text.Encoding.UTF8.GetString(data, offset, len);
                offset += len;
                return val;
            }

            case Protocol16Type.ByteArray:
            {
                int len = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset));
                offset += 4;
                if (len <= 0 || offset + len > data.Length) return Array.Empty<byte>();
                var val = new byte[len];
                Buffer.BlockCopy(data, offset, val, 0, len);
                offset += len;
                return val;
            }

            case Protocol16Type.IntArray:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                var arr = new int[len];
                for (int i = 0; i < len; i++)
                {
                    arr[i] = BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(offset));
                    offset += 4;
                }
                return arr;
            }

            case Protocol16Type.StringArray:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                var arr = new string[len];
                for (int i = 0; i < len; i++)
                {
                    short sLen = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                    offset += 2;
                    if (sLen > 0 && offset + sLen <= data.Length)
                    {
                        arr[i] = System.Text.Encoding.UTF8.GetString(data, offset, sLen);
                        offset += sLen;
                    }
                    else
                    {
                        arr[i] = "";
                    }
                }
                return arr;
            }

            case Protocol16Type.Array:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                byte elementType = data[offset++];
                var arr = new object?[len];
                for (int i = 0; i < len; i++)
                {
                    arr[i] = DeserializeValue(data, ref offset, elementType);
                }
                return arr;
            }

            case Protocol16Type.ObjectArray:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;
                var arr = new object?[len];
                for (int i = 0; i < len; i++)
                {
                    byte elemType = data[offset++];
                    arr[i] = DeserializeValue(data, ref offset, elemType);
                }
                return arr;
            }

            case Protocol16Type.Dictionary:
            {
                byte keyTypeCode = data[offset++];
                byte valTypeCode = data[offset++];
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;

                var dict = new Dictionary<object, object?>();
                for (int i = 0; i < len; i++)
                {
                    byte actualKeyType = keyTypeCode == 0 ? data[offset++] : keyTypeCode;
                    var key = DeserializeValue(data, ref offset, actualKeyType);

                    byte actualValType = valTypeCode == 0 ? data[offset++] : valTypeCode;
                    var val = DeserializeValue(data, ref offset, actualValType);

                    if (key != null)
                        dict[key] = val;
                }
                return dict;
            }

            case Protocol16Type.Hashtable:
            {
                short len = BinaryPrimitives.ReadInt16BigEndian(data.AsSpan(offset));
                offset += 2;

                var dict = new Dictionary<object, object?>();
                for (int i = 0; i < len; i++)
                {
                    byte keyType = data[offset++];
                    var key = DeserializeValue(data, ref offset, keyType);
                    byte valType = data[offset++];
                    var val = DeserializeValue(data, ref offset, valType);
                    if (key != null)
                        dict[key] = val;
                }
                return dict;
            }

            default:
                // Unknown type — skip (dangerous, but we try)
                return null;
        }
    }

    /// <summary>Buffer for reassembling fragmented Photon commands</summary>
    private class FragmentBuffer
    {
        public byte[] Data { get; }
        public int ExpectedCount { get; }
        public int ReceivedCount { get; set; }
        public DateTime CreatedAt { get; } = DateTime.UtcNow;

        public FragmentBuffer(int totalLength, int expectedCount)
        {
            Data = new byte[totalLength];
            ExpectedCount = expectedCount;
        }

        public void AddFragment(int fragmentOffset, byte[] source, int sourceOffset, int length)
        {
            if (fragmentOffset + length <= Data.Length && sourceOffset + length <= source.Length)
            {
                Buffer.BlockCopy(source, sourceOffset, Data, fragmentOffset, length);
            }
        }

        public byte[] GetAssembled() => Data;
    }
}
