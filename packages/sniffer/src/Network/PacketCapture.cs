using PacketDotNet;
using SharpPcap;
using AlbionSniffer.Events;
using AlbionSniffer.Photon;
using AlbionSniffer.Game;

namespace AlbionSniffer.Network;

/// <summary>
/// Captures network packets from all interfaces, filters for Albion Online
/// traffic (UDP port 5056), and routes decoded Photon messages to the
/// game event handler.
///
/// Requires Npcap (comes with Wireshark) or WinPcap to be installed.
/// Uses promiscuous mode to see all traffic on the interface.
/// </summary>
public class PacketCapture
{
    /// <summary>
    /// Albion Online uses UDP port 5056 for game traffic.
    /// The client also uses port 4535 for some web/login traffic.
    /// </summary>
    private const int ALBION_GAME_PORT = 5056;

    private readonly EventBus _eventBus;
    private readonly PhotonDecoder _decoder;
    private readonly AlbionEventHandler _eventHandler;
    private readonly List<ICaptureDevice> _activeDevices = new();
    private bool _running;
    private long _packetCount = 0;
    private System.Timers.Timer? _statsTimer;

    public PacketCapture(EventBus eventBus, string? dataDir = null)
    {
        _eventBus = eventBus;
        _decoder = new PhotonDecoder();
        _eventHandler = new AlbionEventHandler(eventBus, dataDir);
    }

    public void Start()
    {
        Console.Error.WriteLine("[PacketCapture] Enumerating network interfaces...");

        var devices = CaptureDeviceList.Instance;
        if (devices.Count == 0)
        {
            throw new InvalidOperationException(
                "No capture devices found. Make sure Npcap or WinPcap is installed. " +
                "Download Npcap from https://npcap.com/"
            );
        }

        foreach (var device in devices)
        {
            try
            {
                Console.Error.WriteLine($"[PacketCapture] Opening: {device.Description ?? device.Name}");

                device.OnPacketArrival += OnPacketArrival;

                // Open in promiscuous mode with 100ms read timeout
                device.Open(DeviceModes.Promiscuous, 100);

                // Set capture filter to only grab Albion UDP traffic
                device.Filter = $"udp port {ALBION_GAME_PORT}";

                device.StartCapture();
                _activeDevices.Add(device);

                Console.Error.WriteLine($"[PacketCapture] Listening on: {device.Description ?? device.Name}");
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[PacketCapture] Failed to open {device.Name}: {ex.Message}");
            }
        }

        if (_activeDevices.Count == 0)
        {
            throw new InvalidOperationException(
                "Failed to open any capture devices. Try running as Administrator."
            );
        }

        _running = true;
        Console.Error.WriteLine($"[PacketCapture] Capturing on {_activeDevices.Count} interface(s). Waiting for Albion traffic...");

        // Log packet count every 10 seconds so we know if ANY traffic arrives
        _statsTimer = new System.Timers.Timer(10000);
        _statsTimer.Elapsed += (_, _) =>
            Console.Error.WriteLine($"[PacketCapture] UDP port 5056 packets seen: {_packetCount}");
        _statsTimer.Start();

        // Emit ready status
        _eventBus.EmitPlayerEntered(new PlayerEnteredEvent()); // TODO: Replace with a proper status event
    }

    public void Stop()
    {
        _running = false;
        _statsTimer?.Stop();
        _statsTimer?.Dispose();

        foreach (var device in _activeDevices)
        {
            try
            {
                device.StopCapture();
                device.Close();
            }
            catch { /* Ignore cleanup errors */ }
        }

        _activeDevices.Clear();
        Console.Error.WriteLine("[PacketCapture] Stopped.");
    }

    /// <summary>
    /// Called for every captured packet matching our filter.
    /// Extracts UDP payload and passes to Photon decoder.
    /// </summary>
    private void OnPacketArrival(object sender, SharpPcap.PacketCapture e)
    {
        if (!_running) return;

        try
        {
            System.Threading.Interlocked.Increment(ref _packetCount);
            var rawPacket = e.GetPacket();
            var packet = Packet.ParsePacket(rawPacket.LinkLayerType, rawPacket.Data);
            var udpPacket = packet.Extract<UdpPacket>();

            if (udpPacket == null) return;

            // Only process Albion game port traffic
            if (udpPacket.SourcePort != ALBION_GAME_PORT &&
                udpPacket.DestinationPort != ALBION_GAME_PORT)
                return;

            var payload = udpPacket.PayloadData;
            if (payload == null || payload.Length < 12) return;

            // Determine direction
            bool isIncoming = udpPacket.SourcePort == ALBION_GAME_PORT;

            // Decode Photon protocol
            var messages = _decoder.Decode(payload);

            foreach (var message in messages)
            {
                _eventHandler.HandleMessage(message, isIncoming);
            }
        }
        catch (Exception ex)
        {
            // Don't crash on individual packet errors
            Console.Error.WriteLine($"[PacketCapture] Packet error: {ex.Message}");
        }
    }
}
