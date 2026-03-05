namespace AlbionSniffer.Events;

/// <summary>
/// All event types that the sniffer emits as NDJSON to stdout.
/// The Electron app reads these via the SnifferBridge.
/// </summary>

public class AbilityUsedEvent
{
    public string Type { get; init; } = "ability_used";
    public int PlayerId { get; init; }
    public string PlayerName { get; init; } = "";
    public int SpellId { get; init; }
    public string AbilityName { get; init; } = "";
    public string Slot { get; init; } = "";       // Q, W, E, R, F, D
    public int CooldownMs { get; init; }
    public long Timestamp { get; init; }
}

public class PlayerEnteredEvent
{
    public string Type { get; init; } = "player_entered";
    public int PlayerId { get; init; }
    public string PlayerName { get; init; } = "";
    public string GuildName { get; init; } = "";
    public int[] Equipment { get; init; } = Array.Empty<int>();
    public string[] EquipmentNames { get; init; } = Array.Empty<string>();
    public long Timestamp { get; init; }
}

public class PlayerLeftEvent
{
    public string Type { get; init; } = "player_left";
    public int PlayerId { get; init; }
    public long Timestamp { get; init; }
}

public class EquipmentChangedEvent
{
    public string Type { get; init; } = "equipment_changed";
    public int PlayerId { get; init; }
    public int[] Equipment { get; init; } = Array.Empty<int>();
    public string[] EquipmentNames { get; init; } = Array.Empty<string>();
    public long Timestamp { get; init; }
}

/// <summary>
/// Central event bus for routing parsed game events from
/// the Photon decoder to the NDJSON output in Program.cs.
/// </summary>
public class EventBus
{
    public event EventHandler<AbilityUsedEvent>? OnAbilityUsed;
    public event EventHandler<PlayerEnteredEvent>? OnPlayerEntered;
    public event EventHandler<PlayerLeftEvent>? OnPlayerLeft;
    public event EventHandler<EquipmentChangedEvent>? OnEquipmentChanged;

    public void EmitAbilityUsed(AbilityUsedEvent evt) => OnAbilityUsed?.Invoke(this, evt);
    public void EmitPlayerEntered(PlayerEnteredEvent evt) => OnPlayerEntered?.Invoke(this, evt);
    public void EmitPlayerLeft(PlayerLeftEvent evt) => OnPlayerLeft?.Invoke(this, evt);
    public void EmitEquipmentChanged(EquipmentChangedEvent evt) => OnEquipmentChanged?.Invoke(this, evt);
}
