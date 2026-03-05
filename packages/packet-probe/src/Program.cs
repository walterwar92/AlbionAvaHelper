using PacketProbe;

/// <summary>
/// AlbionPacketProbe — исследовательский инструмент для изучения Photon-пакетов.
///
/// Использование:
///   PacketProbe.exe [options]
///
/// Опции:
///   --no-filter                   Запустить без фильтра (показать ВСЕ пакеты)
///   --filter-events 2,3,6,7       Переопределить список подавляемых event-кодов
///   --filter-ops    1,18          Переопределить список подавляемых op-кодов
///   --add-event 14                Добавить один event-код в фильтр
///   --add-op    4                 Добавить один op-код в фильтр
///   --log-file  probe.log         Дублировать вывод в файл
///
/// Горячие клавиши (пока игра активна):
///   Ctrl+Alt+F                    Включить/выключить фильтр, не переключая окно
///
/// Команды в консоли (пока консоль активна):
///   f + Enter                     Включить/выключить фильтр
///   ls + Enter                    Список: что скрыто [-] и что видно [+]
///   -18 + Enter                   Скрыть game=18 (добавить в фильтр)
///   +18 + Enter                   Показать game=18 (убрать из фильтра)
///   -r18 + Enter                  Скрыть op=18 (request)
///   +r18 + Enter                  Показать op=18 (request)
///   ? + Enter                     Справка
///   q + Enter                     Выход
/// </summary>

Console.Title = "AlbionPacketProbe";
PrintBanner();

// ── Argument parsing ────────────────────────────────────────────────────
// Note: 'args' is the built-in top-level-statement parameter (string[] args)
var filter = EventFilter.FromArgs(args);

// ── Optional file log (tee stdout → file) ──────────────────────────────
StreamWriter? fileLog = null;
for (int i = 0; i < args.Length - 1; i++)
{
    if (args[i] == "--log-file")
    {
        string path = args[i + 1];
        fileLog = new StreamWriter(path, append: false) { AutoFlush = true };
        // Intercept stdout so every Console.WriteLine also goes to file
        Console.SetOut(new TeeWriter(Console.Out, fileLog));
        Console.Error.WriteLine($"[Probe] Logging to: {path}");
    }
}

// Redirect decoder noise (PhotonDecoder debug lines) to a separate file
// so it doesn't pollute our packet log.  Check probe-decoder.log if you
// need to debug the Photon parser itself.
var decoderLog = new StreamWriter("probe-decoder.log", append: false) { AutoFlush = true };
Console.SetError(decoderLog);

// ── Status ──────────────────────────────────────────────────────────────
filter.PrintStatus();
Console.WriteLine();
Console.WriteLine("  Color guide:");
Console.ForegroundColor = ConsoleColor.Yellow; Console.Write("  Yellow");
Console.ResetColor(); Console.WriteLine("  = key press");
Console.ForegroundColor = ConsoleColor.Cyan;   Console.Write("  Cyan  ");
Console.ResetColor(); Console.WriteLine("  = spell-related event (CastStart/CastHit etc.)");
Console.ForegroundColor = ConsoleColor.White;  Console.Write("  White ");
Console.ResetColor(); Console.WriteLine("  = client→server request (outgoing)");
Console.ForegroundColor = ConsoleColor.Gray;   Console.Write("  Gray  ");
Console.ResetColor(); Console.WriteLine("  = other server event");
Console.WriteLine();

// ── Keyboard monitor ────────────────────────────────────────────────────
var keyboard   = new KeyboardMonitor(filter);
var keyThread  = new Thread(keyboard.Run)
{
    IsBackground = true,
    Name         = "KeyboardMonitor"
};
keyThread.Start();

// ── Packet capture ──────────────────────────────────────────────────────
var probe = new ProbeCapture(filter, keyboard);

// --cd-target <ms>: set CDR hunt target cooldown (default 5000 = 5 seconds)
for (int i = 0; i < args.Length - 1; i++)
    if (args[i] == "--cd-target" && int.TryParse(args[i + 1], out int cdMs))
        probe.CdTargetMs = cdMs;

// --cd-window <ms>: override visible hunt window (default 2000ms)
for (int i = 0; i < args.Length - 1; i++)
    if (args[i] == "--cd-window" && int.TryParse(args[i + 1], out int wMs))
        probe.CdrHuntWindowMs = wMs;

Console.ForegroundColor = ConsoleColor.DarkCyan;
Console.WriteLine($"[CDR] Target: {probe.CdTargetMs}ms ({probe.CdTargetMs/1000f:0.#}s)" +
                  $"  │  Print window: {probe.CdrHuntWindowMs}ms  │  Diff window: auto");
Console.WriteLine($"[CDR] Markers:  '!!! CD~Xms'  '!!! CD~Xcs'  '<<  CD?'");
Console.WriteLine($"[CDR] DIFF:     press same key 3 times → CAST DIFF block shows changed fields");
Console.WriteLine($"[CDR]           For best results: cast → wait 2×CD → cast → wait → cast");
Console.ResetColor();

// Graceful shutdown on Ctrl+C / process exit
Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    probe.Stop();
    fileLog?.Flush();
    Environment.Exit(0);
};
AppDomain.CurrentDomain.ProcessExit += (_, _) =>
{
    probe.Stop();
    fileLog?.Flush();
};

// Start capture on background thread so main thread can read console commands
var captureThread = new Thread(() =>
{
    try   { probe.Start(); }
    catch (Exception ex)
    {
        KeyboardMonitor.ConsoleWrite(ConsoleColor.Red, $"[Probe] FATAL: {ex.Message}");
        Environment.Exit(1);
    }
})
{
    IsBackground = false,
    Name         = "ProbeCapture"
};
captureThread.Start();

// ── Console command loop ────────────────────────────────────────────────
PrintHelp();

while (true)
{
    string? line = Console.ReadLine();
    if (line == null) break;

    string cmd = line.Trim();

    // ── +N / -N commands (add/remove from filter) ──────────────────
    if (cmd.Length >= 2 && (cmd[0] == '+' || cmd[0] == '-'))
    {
        bool hide   = cmd[0] == '-';    // '-' = hide (add to filter)
        string rest = cmd[1..].Trim();  // everything after +/-

        // Detect "r" prefix → op/request code  (e.g. +r18, -r20)
        bool isOp = rest.StartsWith('r') || rest.StartsWith('R');
        string numStr = isOp ? rest[1..] : rest;

        if (short.TryParse(numStr, out short code))
        {
            if (isOp)
            {
                bool changed = hide ? filter.HideOp(code) : filter.ShowOp(code);
                string verb  = hide ? "hidden" : "visible";
                string state = changed ? "" : " (no change)";
                KeyboardMonitor.ConsoleWrite(
                    hide ? ConsoleColor.DarkGray : ConsoleColor.Green,
                    $"[Filter] op={code} → {verb}{state}");
            }
            else
            {
                bool changed = hide ? filter.HideEvent(code) : filter.ShowEvent(code);
                string verb  = hide ? "hidden" : "visible";
                string state = changed ? "" : " (no change)";
                KeyboardMonitor.ConsoleWrite(
                    hide ? ConsoleColor.DarkGray : ConsoleColor.Green,
                    $"[Filter] game={code} → {verb}{state}");
            }
            filter.PrintStatus();
        }
        else
        {
            Console.WriteLine($"Invalid code '{rest}'. Use: -18  +18  -r18  +r18");
        }
        continue;
    }

    // ── Named commands ──────────────────────────────────────────────
    switch (cmd.ToLowerInvariant())
    {
        case "f":
            filter.Toggle();
            filter.PrintStatus();
            break;

        case "ls":
        case "list":
            filter.PrintDetailed(ProbeCapture.KnownEventsPublic, ProbeCapture.KnownOpsPublic);
            break;

        case "q":
        case "quit":
        case "exit":
            probe.Stop();
            fileLog?.Flush();
            Environment.Exit(0);
            break;

        case "?":
        case "help":
            PrintHelp();
            break;

        case "":
            break;

        default:
            Console.WriteLine($"Unknown: '{cmd}'. Type ? for help.");
            break;
    }
}

// ── Helpers ─────────────────────────────────────────────────────────────

static void PrintBanner()
{
    Console.ForegroundColor = ConsoleColor.DarkCyan;
    Console.WriteLine("╔══════════════════════════════════════════════╗");
    Console.WriteLine("║         AlbionPacketProbe  v1.0              ║");
    Console.WriteLine("║  Passive Photon traffic analyzer             ║");
    Console.WriteLine("║  Does NOT modify game packets or memory      ║");
    Console.WriteLine("╚══════════════════════════════════════════════╝");
    Console.ResetColor();
    Console.WriteLine();
}

static void PrintHelp()
{
    Console.ForegroundColor = ConsoleColor.DarkCyan;
    Console.WriteLine("Commands (type + Enter):");
    Console.ResetColor();
    Console.WriteLine("  f          — toggle filter on/off");
    Console.WriteLine("  ls         — show filter table ([+] visible / [-] hidden)");
    Console.WriteLine();
    Console.ForegroundColor = ConsoleColor.Green;
    Console.Write("  +18");
    Console.ResetColor();
    Console.WriteLine("        — show  game=18  (remove from filter)");
    Console.ForegroundColor = ConsoleColor.DarkGray;
    Console.Write("  -18");
    Console.ResetColor();
    Console.WriteLine("        — hide  game=18  (add to filter)");
    Console.ForegroundColor = ConsoleColor.Green;
    Console.Write("  +r20");
    Console.ResetColor();
    Console.WriteLine("       — show  op=20    (client request)");
    Console.ForegroundColor = ConsoleColor.DarkGray;
    Console.Write("  -r20");
    Console.ResetColor();
    Console.WriteLine("       — hide  op=20");
    Console.WriteLine();
    Console.ForegroundColor = ConsoleColor.DarkCyan;
    Console.WriteLine("  CAST DIFF mode (auto, no command needed):");
    Console.ResetColor();
    Console.WriteLine("    Press ability key 3 times.  After 3rd press you will see:");
    Console.WriteLine("    ╔══ CAST DIFF [Q]→[Q] ══╗  with a list of changed numeric fields.");
    Console.WriteLine("    Field whose Δ ≈ target cooldown = CDR-end timestamp.");
    Console.WriteLine("    TIP: wait 2× cooldown between casts to separate CDR from server clock:");
    Console.WriteLine("      CDR field:         Δ ≈ 5000ms  (constant = cooldown duration)");
    Console.WriteLine("      Server-clock field: Δ ≈ 10000ms (= actual gap between your casts)");
    Console.WriteLine();
    Console.WriteLine("  ?          — this help");
    Console.WriteLine("  q          — quit");
    Console.WriteLine();
    Console.WriteLine("  In-game:   Ctrl+Alt+F — toggle filter without Alt-Tab");
    Console.WriteLine();
}

// ── TeeWriter: duplicates Console.Out to a file ──────────────────────────

internal class TeeWriter : TextWriter
{
    private readonly TextWriter _console;
    private readonly TextWriter _file;

    public TeeWriter(TextWriter console, TextWriter file)
    {
        _console = console;
        _file    = file;
    }

    public override System.Text.Encoding Encoding => _console.Encoding;

    public override void WriteLine(string? value)
    {
        _console.WriteLine(value);
        _file.WriteLine(value);
    }

    public override void Write(string? value)
    {
        _console.Write(value);
        _file.Write(value);
    }

    public override void Flush()
    {
        _console.Flush();
        _file.Flush();
    }
}
