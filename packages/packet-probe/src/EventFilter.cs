namespace PacketProbe;

/// <summary>
/// Configurable filter that suppresses known noisy / uninteresting packets
/// so the probe log stays focused on spell-related events.
///
/// Default suppressed EventData codes (server→client):
///   2   = Heartbeat          (high-freq keepalive)
///   3   = PositionSync       (~10Hz position flood)
///   4   = Move               (every entity move)
///   6   = DamageDealt        (per-hit noise, very frequent)
///   7   = MultiTargetHit     (AoE noise)
///   8   = EntityUpdate       (x/y updates)
///   11  = BatchEntityUpdate  (bulk entity data)
///   19  = AttackResult       (auto-attack result)
///   21  = AttackEnd          (auto-attack end)
///   22  = AttackEnd2         (another end variant)
///   113 = HealthRelated      (HP bar updates)
///   160 = EntityPositionAck  (position ack)
///   246 = BulkEntityUpdate   (bulk sync)
///   273 = StatusBit          (status flags)
///
/// Default suppressed OperationRequest codes (client→server):
///   1   = Ping               (keepalive)
///   18  = Move               (continuous movement)
/// </summary>
public class EventFilter
{
    private readonly HashSet<short> _filteredEvents;
    private readonly HashSet<short> _filteredOps;
    private volatile bool _active = true;

    public bool IsActive => _active;

    // ── Defaults ────────────────────────────────────────────────────────

    private static readonly short[] DefaultEvents =
    [
        2, 3, 4, 6, 7, 8, 11, 19, 21, 22, 113, 160, 246, 273
    ];

    private static readonly short[] DefaultOps =
    [
        1, 18
    ];

    // ── Constructor ─────────────────────────────────────────────────────

    public EventFilter(short[]? filteredEvents = null, short[]? filteredOps = null)
    {
        _filteredEvents = new HashSet<short>(filteredEvents ?? DefaultEvents);
        _filteredOps    = new HashSet<short>(filteredOps    ?? DefaultOps);
    }

    // ── Runtime checks ──────────────────────────────────────────────────

    public bool ShouldSkipEvent(short gameCode) => _active && _filteredEvents.Contains(gameCode);
    public bool ShouldSkipOp(short opCode)      => _active && _filteredOps.Contains(opCode);

    // ── Dynamic add/remove ───────────────────────────────────────────────

    /// <summary>Add game event code to filter → it will be hidden.</summary>
    public bool HideEvent(short code) => _filteredEvents.Add(code);

    /// <summary>Remove game event code from filter → it will be shown.</summary>
    public bool ShowEvent(short code) => _filteredEvents.Remove(code);

    /// <summary>Add op code to filter → it will be hidden.</summary>
    public bool HideOp(short code) => _filteredOps.Add(code);

    /// <summary>Remove op code from filter → it will be shown.</summary>
    public bool ShowOp(short code) => _filteredOps.Remove(code);

    public bool IsEventHidden(short code) => _filteredEvents.Contains(code);
    public bool IsOpHidden(short code)    => _filteredOps.Contains(code);

    // ── Toggle ──────────────────────────────────────────────────────────

    public void Toggle()
    {
        _active = !_active;
    }

    public void Enable()  => _active = true;
    public void Disable() => _active = false;

    // ── Display ─────────────────────────────────────────────────────────

    public void PrintStatus()
    {
        Console.ForegroundColor = _active ? ConsoleColor.DarkYellow : ConsoleColor.Cyan;
        if (_active)
        {
            Console.WriteLine(
                $"[Filter] ON — hiding events [{string.Join(",", _filteredEvents.OrderBy(x => x))}]" +
                $"  ops [{string.Join(",", _filteredOps.OrderBy(x => x))}]");
        }
        else
        {
            Console.WriteLine("[Filter] OFF — ALL packets shown");
        }
        Console.ResetColor();
    }

    /// <summary>
    /// Print a two-column table: HIDDEN codes vs VISIBLE known codes.
    /// Helps understand at a glance what you're seeing and what you're not.
    /// </summary>
    public void PrintDetailed(IReadOnlyDictionary<short, string> knownEvents,
                               IReadOnlyDictionary<short, string> knownOps)
    {
        Console.ForegroundColor = ConsoleColor.DarkCyan;
        Console.WriteLine("─── Filter state ─────────────────────────────────────");
        Console.ResetColor();

        Console.WriteLine($"  Status : {(_active ? "ON (filter active)" : "OFF (showing all)")}");
        Console.WriteLine();

        // Events table
        Console.WriteLine("  game events:");
        foreach (var kv in knownEvents.OrderBy(x => x.Key))
        {
            bool hidden = _filteredEvents.Contains(kv.Key);
            Console.ForegroundColor = hidden ? ConsoleColor.DarkGray : ConsoleColor.Green;
            string icon = hidden ? "[-]" : "[+]";
            Console.WriteLine($"    {icon}  game={kv.Key,-4}  {kv.Value}");
        }
        // Any hidden codes not in the known table
        foreach (var code in _filteredEvents.OrderBy(x => x).Where(c => !knownEvents.ContainsKey(c)))
        {
            Console.ForegroundColor = ConsoleColor.DarkGray;
            Console.WriteLine($"    [-]  game={code,-4}  (unknown)");
        }
        Console.ResetColor();

        Console.WriteLine();
        Console.WriteLine("  op requests:");
        foreach (var kv in knownOps.OrderBy(x => x.Key))
        {
            bool hidden = _filteredOps.Contains(kv.Key);
            Console.ForegroundColor = hidden ? ConsoleColor.DarkGray : ConsoleColor.Green;
            string icon = hidden ? "[-]" : "[+]";
            Console.WriteLine($"    {icon}  op={kv.Key,-5}  {kv.Value}");
        }
        foreach (var code in _filteredOps.OrderBy(x => x).Where(c => !knownOps.ContainsKey(c)))
        {
            Console.ForegroundColor = ConsoleColor.DarkGray;
            Console.WriteLine($"    [-]  op={code,-5}  (unknown)");
        }

        Console.ResetColor();
        Console.ForegroundColor = ConsoleColor.DarkCyan;
        Console.WriteLine("──────────────────────────────────────────────────────");
        Console.ResetColor();
    }

    // ── Factory from CLI args ────────────────────────────────────────────

    /// <summary>
    /// Supported args:
    ///   --filter-events 2,3,6,7     Override suppressed event codes
    ///   --filter-ops    1,18        Override suppressed op codes
    ///   --no-filter                 Start with filter disabled
    ///   --add-event 14              Add single event code to filter
    ///   --add-op    4               Add single op code to filter
    /// </summary>
    public static EventFilter FromArgs(string[] args)
    {
        short[]? events = null;
        short[]? ops    = null;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--filter-events" && i + 1 < args.Length)
                events = ParseShorts(args[++i]);

            if (args[i] == "--filter-ops" && i + 1 < args.Length)
                ops = ParseShorts(args[++i]);
        }

        var filter = new EventFilter(events, ops);

        // Handle add-event / add-op
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--add-event" && i + 1 < args.Length && short.TryParse(args[++i], out var ev))
                filter._filteredEvents.Add(ev);

            if (args[i] == "--add-op" && i + 1 < args.Length && short.TryParse(args[++i], out var op))
                filter._filteredOps.Add(op);
        }

        if (args.Contains("--no-filter"))
            filter.Disable();

        return filter;
    }

    private static short[] ParseShorts(string csv) =>
        csv.Split(',', StringSplitOptions.RemoveEmptyEntries)
           .Select(s => short.Parse(s.Trim()))
           .ToArray();
}
