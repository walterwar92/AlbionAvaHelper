using PacketDotNet;
using SharpPcap;
using AlbionSniffer.Photon;

namespace PacketProbe;

/// <summary>
/// Captures all Albion UDP traffic, decodes Photon Protocol16 messages,
/// and dumps them with full parameter content.
///
/// Color coding:
///   Yellow       = key press (from KeyboardMonitor)
///   Cyan         = spell-related events (CastStart, CastHit, etc.)
///   White        = client OperationRequests (outgoing)
///   Gray         = other server events (filtered or unfiltered)
///   DarkGray     = OperationResponse (rarely interesting)
///   Magenta      = filter toggle notification
///
/// Param format: [key:Type]=value
///   e.g. [0:Int32]=12345  [2:Int32]=6477  [5:Int64]=164932...
/// </summary>
public class ProbeCapture
{
    private const int AlbionPort = 5056;

    // ── Known names (also exposed for the 'ls' console command) ─────────

    public static IReadOnlyDictionary<short, string> KnownEventsPublic => KnownEvents;
    public static IReadOnlyDictionary<short, string> KnownOpsPublic    => KnownOps;

    private static readonly Dictionary<short, string> KnownEvents = new()
    {
        {   1, "Leave"              },
        {   2, "Heartbeat"         },
        {   3, "PositionSync"      },
        {   4, "Move"              },
        {   6, "DamageDealt"       },
        {   7, "MultiTargetHit"    },
        {   8, "EntityUpdate"      },
        {  11, "BatchEntityUpdate" },
        {  13, "NewCharacter"      },
        {  14, "CastHit?"          },   // observed, unconfirmed name
        {  18, "AttackStart?"      },   // confirmed spell ID in key 2
        {  19, "AttackResult"      },
        {  20, "EquipmentChanged"  },
        {  21, "AttackEnd"         },
        {  22, "AttackEnd2"        },
        {  30, "FameGain"          },
        {  43, "AttackCast"        },
        {  47, "CastStart?"        },   // UNCONFIRMED — need combat test
        {  48, "CastCancel"        },
        {  49, "CastTimeUpdate"    },
        {  50, "CastFinish?"       },
        {  51, "CastHit"           },
        {  52, "CastHits"          },
        {  53, "ChannelingEnd"     },
        {  58, "ActiveSpellFx"     },
        {  78, "HealthUpdate"      },
        {  82, "RegenChanged"      },
        { 100, "PartyJoined"       },
        { 101, "PartyDisbanded"    },
        { 102, "PartyPlayerJoined" },
        { 103, "PartyPlayerLeft"   },
        { 104, "PartyChangedOrder" },
        { 105, "PartyLootSetting"  },
        { 106, "PartySilver"       },
        { 110, "NewLoot"           },
        { 113, "HealthRelated"     },
        { 148, "InCombatState"     },
        { 160, "EntityPosAck"      },
        { 246, "BulkEntityUpdate"  },
        { 273, "StatusBit"         },
    };

    private static readonly Dictionary<short, string> KnownOps = new()
    {
        {  1, "Ping"               },
        {  2, "Join"               },
        {  4, "Login"              },
        { 18, "Move"               },
        { 19, "AttackStart"        },
        { 20, "CastStart"          },   // client → server cast request
        { 21, "CastCancel"         },
        { 22, "TerminateToggle"    },
        { 38, "UseItem"            },
        { 45, "EquipItem"          },
    };

    // Spell-related game codes — these get cyan highlighting
    private static readonly HashSet<short> SpellCodes =
    [
        14, 18, 20, 43, 47, 48, 49, 50, 51, 52, 53, 58
    ];

    // ── State ─────────────────────────────────────────────────────────

    private readonly EventFilter     _filter;
    private readonly KeyboardMonitor _keyboard;
    private readonly PhotonDecoder   _decoder = new();
    private readonly List<ICaptureDevice> _devices = [];
    private volatile bool _running;

    /// <summary>
    /// After a key press, ALL filters are suspended and every arriving packet
    /// is shown with CDR markers.
    /// Configurable via --cd-window (default 2000ms).
    /// </summary>
    public int CdrHuntWindowMs { get; set; } = 2_000;

    /// <summary>
    /// Target cooldown in milliseconds to highlight.
    /// Set via --cd-target CLI arg (default = 5000 = 5 seconds).
    /// </summary>
    public int CdTargetMs { get; set; } = 5_000;

    /// <summary>
    /// Silent collection window for diff analysis (extends beyond the visible print window).
    /// Automatically = max(CdrHuntWindowMs, CdTargetMs + 3000) so we capture
    /// late cooldown-end packets that arrive after the cast animation completes.
    /// </summary>
    private int CdrDiffWindowMs => Math.Max(CdrHuntWindowMs, CdTargetMs + 3_000);

    // ── Snapshot tracking for diff between consecutive casts ─────────────
    //
    //  USAGE:  Press the same ability key 3 times (e.g. Q → wait → Q → wait → Q).
    //          After the 3rd press you will see a CAST DIFF block comparing the
    //          numeric fields from cast 1 vs cast 2.
    //
    //  TRICK:  To separate CDR-end-timestamp from server-clock fields:
    //            Cast 1, then wait EXACTLY 1 cooldown (5s), then cast 2.
    //            CDR field:          Δ ≈ 5000ms  (cooldown duration)
    //            Server-clock field: Δ ≈ 5000ms  (same — can't distinguish here)
    //          Better: cast 2, then wait 2 × cooldown (10s) before cast 3.
    //            CDR field:          Δ ≈ 5000ms  (still just the cooldown)
    //            Server-clock field: Δ ≈ 10000ms (time between cast 2 and cast 3)
    //          The field that shows Δ ≈ 5000ms despite a 10s gap = CDR timestamp!
    private readonly object _snapLock = new();
    private record SnapEntry(short GameCode, byte ParamKey, string TypeName, long Value);
    private List<SnapEntry>? _prevSnap;
    private string           _prevSnapLabel = "";
    private List<SnapEntry>  _currSnap      = [];
    private long             _currSnapKeyTs = -1;
    private string           _currSnapLabel = "";

    public ProbeCapture(EventFilter filter, KeyboardMonitor keyboard)
    {
        _filter   = filter;
        _keyboard = keyboard;
    }

    // ── Lifecycle ────────────────────────────────────────────────────

    public void Start()
    {
        Console.Error.WriteLine("[Probe] Opening capture devices...");
        var devices = CaptureDeviceList.Instance;

        if (devices.Count == 0)
            throw new InvalidOperationException(
                "No capture devices found. Install Npcap (https://npcap.com) and run as Administrator.");

        foreach (var device in devices)
        {
            try
            {
                device.OnPacketArrival += OnPacketArrival;
                device.Open(DeviceModes.Promiscuous, 100);
                device.Filter = $"udp port {AlbionPort}";
                device.StartCapture();
                _devices.Add(device);
                Console.Error.WriteLine($"[Probe] Listening: {device.Description ?? device.Name}");
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[Probe] Skipped {device.Name}: {ex.Message}");
            }
        }

        if (_devices.Count == 0)
            throw new InvalidOperationException(
                "Failed to open any device. Run as Administrator.");

        _running = true;

        KeyboardMonitor.ConsoleWrite(ConsoleColor.Green,
            $"[Probe] Capturing on {_devices.Count} interface(s). Waiting for Albion traffic on UDP {AlbionPort}...");
    }

    public void Stop()
    {
        _running = false;
        foreach (var d in _devices)
        {
            try { d.StopCapture(); d.Close(); } catch { /* ignore */ }
        }
        _devices.Clear();
        Console.Error.WriteLine("[Probe] Stopped.");
    }

    // ── Capture callback ─────────────────────────────────────────────

    private void OnPacketArrival(object _, SharpPcap.PacketCapture e)
    {
        if (!_running) return;
        try
        {
            var raw = e.GetPacket();
            var pkt = Packet.ParsePacket(raw.LinkLayerType, raw.Data);
            var udp = pkt.Extract<UdpPacket>();
            if (udp == null) return;

            if (udp.SourcePort != AlbionPort && udp.DestinationPort != AlbionPort) return;

            bool incoming = udp.SourcePort == AlbionPort;
            var payload = udp.PayloadData;
            if (payload == null || payload.Length < 12) return;

            var messages = _decoder.Decode(payload);
            foreach (var msg in messages)
                PrintMessage(msg, incoming);
        }
        catch { /* ignore individual parse errors */ }
    }

    // ── Printing ─────────────────────────────────────────────────────

    private void PrintMessage(PhotonDecoder.PhotonMessage msg, bool incoming)
    {
        var  ts   = DateTime.Now.ToString("HH:mm:ss.fff");
        bool isEv = msg.Type == PhotonDecoder.MessageType.EventData;
        bool isRq = msg.Type == PhotonDecoder.MessageType.OperationRequest;
        bool isRs = msg.Type == PhotonDecoder.MessageType.OperationResponse;

        // Resolve true game event code from Photon parameter 252
        short gameCode = msg.OperationCode;
        if (isEv && msg.Parameters.TryGetValue(252, out var raw252) && raw252 != null)
        {
            gameCode = raw252 switch
            {
                byte b  => b,
                short s => s,
                int i   => (short)i,
                _       => gameCode
            };
        }

        // ── CDR hunt window: check BEFORE filter so we catch everything ──
        long nowMs        = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long lastKeyMs    = _keyboard.LastKeyPressMs;   // read once for consistency
        long msSinceKey   = nowMs - lastKeyMs;
        bool inHuntWindow = msSinceKey >= 0 && msSinceKey <= CdrHuntWindowMs;
        bool inDiffWindow = msSinceKey >= 0 && msSinceKey <= CdrDiffWindowMs;
        string keyCtx     = inHuntWindow ? _keyboard.LastKeyLabel : "";

        // ── Snapshot: detect new keypress → chain prev/curr snapshots ────
        // Works even when filter is ON (diff runs in background silently).
        if (inDiffWindow && lastKeyMs != _currSnapKeyTs)
        {
            // A new keypress started — finalize the previous window's data
            List<SnapEntry>? sPrev = null, sCurr = null;
            string sPrevLbl = "", sCurrLbl = "";
            lock (_snapLock)
            {
                if (_currSnap.Count > 0)
                {
                    // Previous window had data: chain it as the new "prev"
                    sPrev    = _prevSnap;
                    sPrevLbl = _prevSnapLabel;
                    sCurr    = _currSnap;
                    sCurrLbl = _currSnapLabel;
                    _prevSnap      = _currSnap;
                    _prevSnapLabel = _currSnapLabel;
                }
                _currSnap      = [];
                _currSnapKeyTs = lastKeyMs;
                _currSnapLabel = _keyboard.LastKeyLabel;
            }
            // Print diff OUTSIDE the lock to avoid holding it during console I/O
            if (sPrev?.Count > 0 && sCurr?.Count > 0)
                PrintCastDiff(sPrev, sCurr, sPrevLbl, sCurrLbl, CdTargetMs);
        }

        // Silently collect numeric values during diff window (extends past visible window)
        if (inDiffWindow)
        {
            lock (_snapLock)
            {
                foreach (var kv in msg.Parameters)
                    if (ExtractLong(kv.Value) is long n)
                        _currSnap.Add(new SnapEntry(
                            gameCode, kv.Key, kv.Value?.GetType().Name ?? "?", n));
            }
        }

        // ── Apply filter — BYPASS during hunt window ───────────────
        if (!inHuntWindow)
        {
            if (isEv && _filter.ShouldSkipEvent(gameCode))  return;
            if (isRq && _filter.ShouldSkipOp(msg.OperationCode)) return;
        }

        // ── Build label ───────────────────────────────────────────
        string typeTag = msg.Type switch
        {
            PhotonDecoder.MessageType.EventData       => "EVT",
            PhotonDecoder.MessageType.OperationRequest  => "REQ",
            PhotonDecoder.MessageType.OperationResponse => "RES",
            _ => "???"
        };

        string dir = incoming ? "SRV→CLI" : "CLI→SRV";

        string codePart;
        if (isEv)
        {
            string name = KnownEvents.TryGetValue(gameCode, out var en) ? $"={en}" : "";
            codePart = $"game={gameCode}{name}";
        }
        else
        {
            string name = KnownOps.TryGetValue(msg.OperationCode, out var on) ? $"={on}" : "";
            codePart = $"op={msg.OperationCode}{name}";
        }

        // ── Build param dump ──────────────────────────────────────
        var paramParts = msg.Parameters
            .Where(kv => kv.Key != 252)   // skip the internal routing key
            .OrderBy(kv => kv.Key)
            .Select(kv => FormatParam(kv.Key, kv.Value, inHuntWindow, keyCtx, CdTargetMs));

        string paramStr = string.Join("  ", paramParts);

        // ── Color ─────────────────────────────────────────────────
        // During hunt window: normally-filtered packets show in DarkGreen
        // so you can tell "this was hidden before" vs regular output.
        ConsoleColor color;
        if (isEv && SpellCodes.Contains(gameCode))
            color = ConsoleColor.Cyan;
        else if (isRq)
            color = ConsoleColor.White;
        else if (isRs)
            color = ConsoleColor.DarkGray;
        else if (inHuntWindow)
            color = ConsoleColor.DarkGreen;   // normally filtered, revealed by hunt
        else
            color = ConsoleColor.Gray;

        // Label the hunt-window packets so they're obviously from the window
        string huntTag = inHuntWindow ? $" +{msSinceKey}ms" : "";
        string line    = $"[{ts}]{huntTag} {typeTag} {dir}  {codePart}  {paramStr}";

        KeyboardMonitor.ConsoleWrite(color, line);
    }

    // ── Param formatting ─────────────────────────────────────────────

    private static string FormatParam(
        byte key, object? value,
        bool cdrHunt = false, string keyCtx = "",
        int cdTargetMs = 5_000)
    {
        string typeName = value?.GetType().Name ?? "null";
        string body     = cdrHunt
            ? FormatValueHunt(value, keyCtx, cdTargetMs, depth: 0)
            : FormatValueNormal(value);
        return $"[{key}:{typeName}]={body}";
    }

    // ── Normal (non-hunt) formatter ───────────────────────────────────

    private static string FormatValueNormal(object? value) => value switch
    {
        null          => "null",
        string s      => s.Length > 32 ? $"\"{s[..32]}…\"" : $"\"{s}\"",
        byte[] arr    => arr.Length > 12
                             ? $"bytes[{arr.Length}]:{BitConverter.ToString(arr, 0, 8)}…"
                             : $"bytes[{arr.Length}]:{BitConverter.ToString(arr)}",
        int[] arr     => arr.Length > 10
                             ? $"int[{arr.Length}]{{{string.Join(",", arr.Take(10))}…}}"
                             : $"int[{arr.Length}]{{{string.Join(",", arr)}}}",
        object?[] arr => $"obj[{arr.Length}]",  // collapsed outside hunt mode
        _             => value.ToString() ?? "?"
    };

    // ── Hunt-mode formatter: expands obj[] and interprets byte[] ─────

    /// <summary>
    /// In CDR hunt mode every value is fully expanded so nothing is hidden.
    ///
    /// object?[] → expanded element-by-element with CDR marks on each
    /// byte[]    → shown as hex PLUS reinterpreted as BE int32 / int16 / float
    ///             (Photon uses big-endian; cooldown may sit in those bytes)
    /// int[]     → every element checked for CDR range
    /// scalar    → CDR mark appended if in range
    /// </summary>
    private static string FormatValueHunt(object? value, string keyCtx, int cdTargetMs, int depth)
    {
        // Guard against pathological nesting
        if (depth > 3) return FormatValueNormal(value);

        switch (value)
        {
            case null:
                return "null";

            case string s:
                return s.Length > 32 ? $"\"{s[..32]}…\"" : $"\"{s}\"";

            // ── object array: expand each element ─────────────────────
            case object?[] arr:
            {
                if (arr.Length == 0) return "obj[0]";
                var sb = new System.Text.StringBuilder();
                sb.Append($"obj[{arr.Length}]{{");
                for (int i = 0; i < arr.Length; i++)
                {
                    string elemType = arr[i]?.GetType().Name ?? "null";
                    string elemVal  = FormatValueHunt(arr[i], keyCtx, cdTargetMs, depth + 1);
                    sb.Append($"[{i}:{elemType}]={elemVal}");
                    if (i < arr.Length - 1) sb.Append("  ");
                }
                sb.Append('}');
                return sb.ToString();
            }

            // ── int array: check each element for CDR range ───────────
            case int[] arr:
            {
                var parts = arr.Select(v =>
                    $"{v}{CdrMarkInt(v, cdTargetMs, keyCtx)}");
                string joined = string.Join(",", parts);
                return arr.Length > 12
                    ? $"int[{arr.Length}]{{{string.Join(",", arr.Take(12).Select(v => $"{v}{CdrMarkInt(v, cdTargetMs, keyCtx)}"))}…}}"
                    : $"int[{arr.Length}]{{{joined}}}";
            }

            // ── byte array: hex + BE reinterpretation ─────────────────
            case byte[] arr:
            {
                string hex = BitConverter.ToString(arr);  // full hex in hunt mode
                var interpretations = new System.Text.StringBuilder();

                // Walk the byte array and try every 4-byte window as BE-Int32 / BE-Float
                // and every 2-byte window as BE-Int16
                long nowMs  = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var hits = new List<string>();

                // 8-byte BE-Int64 windows — check for Unix CDR-end timestamps
                for (int i = 0; i <= arr.Length - 8; i++)
                {
                    long beInt64 =
                        ((long)arr[i]   << 56) | ((long)arr[i+1] << 48) |
                        ((long)arr[i+2] << 40) | ((long)arr[i+3] << 32) |
                        ((long)arr[i+4] << 24) | ((long)arr[i+5] << 16) |
                        ((long)arr[i+6] <<  8) | arr[i+7];
                    if (beInt64 > 946_684_800_000L)
                    {
                        long delta = beInt64 - nowMs;
                        if (delta >= 100 && delta <= 120_000)
                            hits.Add($"@{i}:BE-i64={beInt64} !!! CDR-END in ~{delta}ms [{keyCtx}]");
                    }
                }

                // 4-byte BE-Int32 / BE-Float windows
                for (int i = 0; i <= arr.Length - 4; i++)
                {
                    int   beInt32 = (arr[i] << 24) | (arr[i+1] << 16) | (arr[i+2] << 8) | arr[i+3];
                    float beFloat = BitConverter.IsLittleEndian
                        ? BitConverter.ToSingle([arr[i+3], arr[i+2], arr[i+1], arr[i]], 0)
                        : BitConverter.ToSingle(arr, i);

                    string markI = CdrMarkInt(beInt32, cdTargetMs, keyCtx);
                    string markF = CdrMarkFloat(beFloat, cdTargetMs, keyCtx);

                    if (!string.IsNullOrEmpty(markI))
                        hits.Add($"@{i}:BE-i32={beInt32}{markI}");
                    if (!string.IsNullOrEmpty(markF) && !float.IsNaN(beFloat) && !float.IsInfinity(beFloat))
                        hits.Add($"@{i}:BE-f32={beFloat:F2}{markF}");
                }

                // 2-byte BE-Int16 windows
                for (int i = 0; i <= arr.Length - 2; i++)
                {
                    short beInt16 = (short)((arr[i] << 8) | arr[i+1]);
                    string markS  = CdrMarkInt(beInt16, cdTargetMs, keyCtx);
                    if (!string.IsNullOrEmpty(markS))
                        hits.Add($"@{i}:BE-i16={beInt16}{markS}");
                }

                string hitsStr = hits.Count > 0
                    ? "  HITS:{" + string.Join(" ", hits) + "}"
                    : "";
                return $"bytes[{arr.Length}]:{hex}{hitsStr}";
            }

            // ── Int64: three possible timestamp encodings ────────────────
            //
            //  A) Unix ms  (> ~year 2000): 1_735_000_005_123
            //     delta = value - unixNow  → should be ~cdTargetMs
            //
            //  B) Server-relative ms (server uptime): e.g. 21_605_000
            //     Server started 6h ago → serverNow = 21_600_000
            //     cooldownEnd = serverNow + 5000 = 21_605_000
            //     We can't know serverNow, but two consecutive casts
            //     of the same spell should show values ~5000 apart.
            //     So we print the raw value — user can spot the pattern.
            //
            //  C) Small value — regular integer, check normal CDR range.
            case long l:
            {
                long nowMs  = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                long deltaF = l - nowMs;
                long deltaP = nowMs - l;

                // A) Unix ms timestamp
                if (l > 946_684_800_000L)
                {
                    if (deltaF >= 100 && deltaF <= 120_000)
                        return $"{l}  !!! CDR-END in ~{deltaF}ms [{keyCtx}]";
                    if (deltaF > -500 && deltaF < 100)
                        return $"{l}  ~ cast-ts (delta={deltaF}ms)";
                    if (deltaP >= 0 && deltaP <= 2_000)
                        return $"{l}  ~ recent-ts ({deltaP}ms ago)";
                    // Still show raw + delta so user can evaluate
                    return $"{l}  (unix+{deltaF}ms)";
                }

                // B) Server-relative ms: medium-range values (1s … 48h uptime)
                //    Can't auto-detect the CDR here — print raw value with note.
                //    User: cast twice, diff between two key5 values = cooldown!
                if (l > 1_000 && l < 172_800_000L)
                    return $"{l}  [server-rel-ts? cast twice & diff values = CD]";

                // C) Small — treat as regular number
                return l.ToString() + CdrMarkInt(l, cdTargetMs, keyCtx);
            }

            // ── other scalars ─────────────────────────────────────────
            default:
            {
                string raw = value.ToString() ?? "?";

                long? intVal = value switch
                {
                    int i   => i,
                    short s => s,
                    byte b  => b,
                    _       => null
                };
                float? fltVal = value switch
                {
                    float f  => f,
                    double d => (float)d,
                    _        => null
                };

                string mark = intVal.HasValue
                    ? CdrMarkInt(intVal.Value, cdTargetMs, keyCtx)
                    : fltVal.HasValue
                        ? CdrMarkFloat(fltVal.Value, cdTargetMs, keyCtx)
                        : "";

                return raw + mark;
            }
        }
    }

    // ── CDR mark helpers ──────────────────────────────────────────────

    private static string CdrMarkInt(long v, int cdTargetMs, string keyCtx)
    {
        const double tol = 0.30;
        double msLo = cdTargetMs * (1 - tol);
        double msHi = cdTargetMs * (1 + tol);
        double csLo = (cdTargetMs / 10.0) * (1 - tol);
        double csHi = (cdTargetMs / 10.0) * (1 + tol);

        if (v >= (long)msLo && v <= (long)msHi)
            return $" !!! CD~{cdTargetMs}ms [{keyCtx}]";
        if (v >= (long)csLo && v <= (long)csHi)
            return $" !!! CD~{cdTargetMs/10}cs [{keyCtx}]";
        if (v >= 200 && v <= 60_000)
            return $" <<  CD?[{keyCtx}]";
        return "";
    }

    private static string CdrMarkFloat(float f, int cdTargetMs, string keyCtx)
    {
        const double tol = 0.30;
        double sfLo = (cdTargetMs / 1000.0) * (1 - tol);
        double sfHi = (cdTargetMs / 1000.0) * (1 + tol);

        if (f >= (float)sfLo && f <= (float)sfHi)
            return $" !!! CD~{cdTargetMs/1000f:0.#}s [{keyCtx}]";
        if (f >= 0.2f && f <= 60.0f)
            return $" <<  CD?[{keyCtx}]";
        return "";
    }

    // ── Diff helpers ──────────────────────────────────────────────────────

    /// <summary>
    /// Extract a comparable Int64 from any numeric param value.
    /// Float → scaled to ms (*1000) so delta comparisons stay in milliseconds.
    /// Returns null for non-numeric types (string, byte[], etc.).
    /// </summary>
    private static long? ExtractLong(object? value) => value switch
    {
        int   i => i,
        long  l => l,
        float f => float.IsNaN(f) || float.IsInfinity(f) ? null : (long)(f * 1000),
        _       => null
    };

    /// <summary>
    /// Compare two hunt-window snapshots and print fields whose value changed.
    ///
    /// HOW TO READ THE OUTPUT:
    ///   Δ ≈ cdTargetMs (e.g. 5000) → likely CDR-end timestamp (cooldown duration)
    ///   Δ ≈ time between your two casts → server clock at cast time (not CDR)
    ///   Fields with Float type are stored scaled ×1000 (ms), label says "(×1000)".
    ///
    /// BEST PRACTICE:
    ///   Cast Q → wait 2× cooldown (10s) → cast Q → wait → cast Q
    ///   CDR field shows Δ ≈ 5000ms even though gap was 10s.
    ///   Server-clock field shows Δ ≈ 10000ms.
    /// </summary>
    private static void PrintCastDiff(
        List<SnapEntry> prev, List<SnapEntry> curr,
        string prevLabel, string currLabel, int cdTargetMs)
    {
        // Last value seen per (gameCode, paramKey) in each window
        var prevMap = new Dictionary<(short g, byte k), (string type, long val)>();
        foreach (var e in prev)
            prevMap[(e.GameCode, e.ParamKey)] = (e.TypeName, e.Value);

        var currMap = new Dictionary<(short g, byte k), (string type, long val)>();
        foreach (var e in curr)
            currMap[(e.GameCode, e.ParamKey)] = (e.TypeName, e.Value);

        const double tol = 0.30;
        var lines = new List<(string text, ConsoleColor color)>();

        foreach (var kv in currMap.OrderBy(x => x.Key.g).ThenBy(x => x.Key.k))
        {
            if (!prevMap.TryGetValue(kv.Key, out var pv)) continue;
            long delta    = kv.Value.val - pv.val;
            if (delta == 0) continue;

            long   absDelta = Math.Abs(delta);
            string typeName = kv.Value.type;
            bool   isFloat  = typeName == "Single";

            bool isCdrMs = absDelta >= (long)(cdTargetMs * (1 - tol)) &&
                           absDelta <= (long)(cdTargetMs * (1 + tol));
            bool isCdrCs = absDelta >= (long)(cdTargetMs / 10.0 * (1 - tol)) &&
                           absDelta <= (long)(cdTargetMs / 10.0 * (1 + tol));

            string scaleNote = isFloat ? " (×1000)" : "";
            string tag  = $"game={kv.Key.g,-4} key={kv.Key.k}:{typeName,-8}{scaleNote}";
            string hint = isCdrMs ? $"  *** CDR ~{cdTargetMs}ms ***"
                        : isCdrCs ? $"  *** CDR ~{cdTargetMs / 10}cs ***"
                        : "";

            // Show actual float values when applicable
            string valStr = isFloat
                ? $"{pv.val / 1000.0:F3}s → {kv.Value.val / 1000.0:F3}s"
                : $"{pv.val} → {kv.Value.val}";

            string line = $"  {tag}  {valStr}  Δ={delta:+#;-#;0}{hint}";
            lines.Add((line, isCdrMs || isCdrCs ? ConsoleColor.Green : ConsoleColor.DarkYellow));
        }

        KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkCyan,
            $"╔══ CAST DIFF  [{prevLabel}] → [{currLabel}]   {lines.Count} field(s) changed ══╗");
        KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkCyan,
            $"║  CDR field: Δ ≈ {cdTargetMs}ms  |  Server-clock field: Δ ≈ gap between casts");
        KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkCyan,
            $"║  TIP: wait 2× cooldown between casts to separate CDR from server clock");

        if (lines.Count == 0)
        {
            KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkGray,
                "  ► No shared numeric (int/long/float) fields changed between these two casts.");
            KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkGray,
                "  ► Cooldown is likely CLIENT-SIDE only — look in ao-bin-dumps XML, not packets.");
        }
        else
        {
            foreach (var (text, color) in lines)
                KeyboardMonitor.ConsoleWrite(color, text);
        }

        KeyboardMonitor.ConsoleWrite(ConsoleColor.DarkCyan, "╚══ END DIFF ══╝");
    }
}
