using System.Text.Json;
using AlbionSniffer.Network;
using AlbionSniffer.Events;

namespace AlbionSniffer;

/// <summary>
/// Albion Dungeon HUD — Photon Packet Sniffer
///
/// Captures Albion Online network traffic via Npcap/WinPcap,
/// parses Photon Protocol16 packets, extracts ability usage events,
/// and outputs them as NDJSON to stdout for the Electron overlay.
///
/// Usage:
///   AlbionSniffer.exe [--data-dir &lt;path&gt;]
///
///   --data-dir  Path to the directory containing items.json and spells.json.
///               Defaults to searching relative to the executable.
///
/// Legality note: SBI has confirmed passive network monitoring is allowed.
/// This tool does NOT modify packets or inject into the game process.
/// See: https://forum.albiononline.com/index.php/Thread/51604
/// </summary>
class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false
    };

    static void Main(string[] args)
    {
        // ── Parse arguments ──────────────────────────────────────────
        string? dataDir = ParseArg(args, "--data-dir");

        Console.Error.WriteLine("[AlbionSniffer] Albion Dungeon HUD Sniffer v0.1.0");
        Console.Error.WriteLine("[AlbionSniffer] Passive network monitor — does NOT modify game traffic");

        if (!string.IsNullOrEmpty(dataDir))
            Console.Error.WriteLine($"[AlbionSniffer] Data directory: {dataDir}");

        // ── Event bus ────────────────────────────────────────────────
        var eventBus = new EventBus();

        eventBus.OnAbilityUsed += (_, evt) =>
        {
            Console.WriteLine(JsonSerializer.Serialize(evt, JsonOptions));
            Console.Out.Flush();
        };

        eventBus.OnPlayerEntered += (_, evt) =>
        {
            Console.WriteLine(JsonSerializer.Serialize(evt, JsonOptions));
            Console.Out.Flush();
        };

        eventBus.OnPlayerLeft += (_, evt) =>
        {
            Console.WriteLine(JsonSerializer.Serialize(evt, JsonOptions));
            Console.Out.Flush();
        };

        eventBus.OnEquipmentChanged += (_, evt) =>
        {
            Console.WriteLine(JsonSerializer.Serialize(evt, JsonOptions));
            Console.Out.Flush();
        };

        var statusEvent = new { type = "sniffer_status", status = "starting", timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
        Console.WriteLine(JsonSerializer.Serialize(statusEvent, JsonOptions));
        Console.Out.Flush();

        // ── Start capture ────────────────────────────────────────────
        try
        {
            var capture = new PacketCapture(eventBus, dataDir);

            Console.CancelKeyPress += (_, e) =>
            {
                e.Cancel = true;
                Console.Error.WriteLine("[AlbionSniffer] Shutting down...");
                capture.Stop();
            };

            AppDomain.CurrentDomain.ProcessExit += (_, _) => capture.Stop();

            capture.Start();

            Thread.Sleep(Timeout.Infinite);
        }
        catch (Exception ex)
        {
            var errorEvent = new { type = "sniffer_error", message = ex.Message, timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
            Console.WriteLine(JsonSerializer.Serialize(errorEvent, JsonOptions));
            Console.Out.Flush();
            Console.Error.WriteLine($"[AlbionSniffer] Fatal error: {ex}");
            Environment.Exit(1);
        }
    }

    private static string? ParseArg(string[] args, string flag)
    {
        for (int i = 0; i < args.Length - 1; i++)
            if (args[i] == flag)
                return args[i + 1];
        return null;
    }
}
