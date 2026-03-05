using System.Runtime.InteropServices;

namespace PacketProbe;

/// <summary>
/// Polls GetAsyncKeyState at ~60 Hz to detect ability key presses
/// while Albion Online has focus. Logs each press with a timestamp so
/// you can correlate them with the Photon packets that appear right after.
///
/// Tracked keys:
///   Q W E R T F D  — typical ability slots
///   1 2 3 4 5      — hotbar / consumable keys
///   SPACE          — dodge / mount
///
/// In-game hotkey:
///   Ctrl+Alt+F → toggle packet filter on/off without Alt-Tabbing
///
/// Console hotkey (console window focused):
///   'f' + Enter → same toggle
/// </summary>
public class KeyboardMonitor
{
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    private const int VK_CONTROL = 0x11;
    private const int VK_MENU    = 0x12; // Alt

    // VirtualKey → display label for ability keys we care about
    private static readonly (int VKey, string Label)[] TrackedKeys =
    [
        (0x51, "Q"),
        (0x57, "W"),
        (0x45, "E"),
        (0x52, "R"),
        (0x54, "T"),
        (0x46, "F"),
        (0x44, "D"),
        (0x31, "1"),
        (0x32, "2"),
        (0x33, "3"),
        (0x34, "4"),
        (0x35, "5"),
        (0x20, "SPACE"),
    ];

    private readonly EventFilter _filter;
    private readonly HashSet<int> _heldKeys = [];
    private bool _filterHotkeyHeld; // tracks Ctrl+Alt+F edge

    // Use Interlocked for thread-safe 64-bit access (volatile doesn't support long).
    private long _lastKeyPressMs;
    private string _lastKeyLabel = "";

    /// <summary>Unix-ms timestamp of the last ability key press (thread-safe read).</summary>
    public long LastKeyPressMs => Interlocked.Read(ref _lastKeyPressMs);

    /// <summary>Label of the last pressed key, e.g. "Q" or "W".</summary>
    public string LastKeyLabel => Volatile.Read(ref _lastKeyLabel);

    public KeyboardMonitor(EventFilter filter) => _filter = filter;

    /// <summary>
    /// Blocking poll loop — run on a dedicated background thread.
    /// </summary>
    public void Run()
    {
        while (true)
        {
            bool ctrl = IsDown(VK_CONTROL);
            bool alt  = IsDown(VK_MENU);

            // ── Ctrl+Alt+F: in-game filter toggle ─────────────────────
            bool filterCombo = ctrl && alt && IsDown(0x46 /*F*/);
            if (filterCombo && !_filterHotkeyHeld)
            {
                _filterHotkeyHeld = true;
                _filter.Toggle();
                ConsoleWrite(ConsoleColor.Magenta,
                    $"[{Ts()}] *** [Ctrl+Alt+F] Filter now {(_filter.IsActive ? "ON" : "OFF")} ***");
            }
            else if (!filterCombo)
            {
                _filterHotkeyHeld = false;
            }

            // ── Ability keys (ignore when Ctrl/Alt held to avoid clutter) ──
            if (!ctrl && !alt)
            {
                foreach (var (vKey, label) in TrackedKeys)
                {
                    bool pressed = IsDown(vKey);
                    bool wasHeld = _heldKeys.Contains(vKey);

                    if (pressed && !wasHeld)
                    {
                        _heldKeys.Add(vKey);
                        Interlocked.Exchange(ref _lastKeyPressMs, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                        Volatile.Write(ref _lastKeyLabel, label);
                        ConsoleWrite(ConsoleColor.Yellow,
                            $"[{Ts()}] >>> KEY {label}  [CDR hunt active for 300ms]");
                    }
                    else if (!pressed && wasHeld)
                    {
                        _heldKeys.Remove(vKey);
                    }
                }
            }

            Thread.Sleep(16); // ~60 polls/sec
        }
    }

    private static bool IsDown(int vKey) => (GetAsyncKeyState(vKey) & 0x8000) != 0;

    private static string Ts() => DateTime.Now.ToString("HH:mm:ss.fff");

    private static readonly object _consoleLock = new();

    internal static void ConsoleWrite(ConsoleColor color, string line)
    {
        lock (_consoleLock)
        {
            Console.ForegroundColor = color;
            Console.WriteLine(line);
            Console.ResetColor();
        }
    }
}
