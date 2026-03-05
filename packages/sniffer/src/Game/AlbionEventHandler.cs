using AlbionSniffer.Events;
using AlbionSniffer.Photon;
using static AlbionSniffer.Photon.PhotonDecoder;

namespace AlbionSniffer.Game;

/// <summary>
/// Routes decoded Photon messages to game-specific event handling logic.
///
/// Spell lookup strategy (in priority order):
///   1. Packet cooldown (key 3) — always reliable for cooldown duration
///   2. SpellDatabase.GetById(spellId) — direct ID match if we've mapped it
///   3. SpellDatabase.GetByItem(baseName, slot) — item+slot fallback once we know
///      which slot was cast (requires slot field in the packet or slot index mapping)
///   4. Unknown — emit with spellId as name, use packet cooldown
/// </summary>
public class AlbionEventHandler
{
    private readonly EventBus     _eventBus;
    private readonly PlayerTracker _playerTracker;
    private readonly SpellDatabase _spellDb;
    private readonly ItemDatabase  _itemDb;

    // ── Local player identification ─────────────────────────────────────
    // When op=20 (CastStart request) fires, we record the spellId.
    // When game=18 fires shortly after with the same spellId, the sourceId = local player.
    private int  _localPlayerId;
    private int  _lastLocalSpellId;
    private long _lastLocalCastMs;

    // Spell IDs confirmed as real abilities (not auto-attacks) via op=20 observation.
    // op=19 = AttackStart (auto-attacks), op=20 = CastStart (spell abilities).
    // If we've seen a spellId in op=20, it's definitely a spell.
    private readonly HashSet<int> _confirmedSpellIds = new();

    public AlbionEventHandler(EventBus eventBus, string? dataDir = null)
    {
        _eventBus      = eventBus;
        _playerTracker = new PlayerTracker();
        _spellDb       = new SpellDatabase(dataDir);
        _itemDb        = new ItemDatabase(dataDir);
    }

    public void HandleMessage(PhotonMessage message, bool isIncoming)
    {
        switch (message.Type)
        {
            case MessageType.EventData when isIncoming:
                HandleEvent(message);
                break;

            case MessageType.OperationRequest when !isIncoming:
                HandleRequest(message);
                break;

            case MessageType.OperationResponse when isIncoming:
                HandleResponse(message);
                break;
        }
    }

    // ─── Event Router ─────────────────────────────────────────────────

    private void HandleEvent(PhotonMessage message)
    {
        // Resolve actual game event code from parameter 252 if present
        short resolvedCode;
        if (message.Parameters.TryGetValue(252, out var code252Obj) && code252Obj != null)
        {
            resolvedCode = code252Obj switch
            {
                byte b  => b,
                short s => s,
                int i   => (short)i,
                _       => message.OperationCode
            };
        }
        else
        {
            resolvedCode = message.OperationCode;
        }

        var eventCode = (EventCode)resolvedCode;

        if (eventCode is EventCode.PositionSync or EventCode.Heartbeat)
            return;

        var paramKeys = string.Join(",", message.Parameters.Keys.OrderBy(k => k));
        Console.Error.WriteLine($"[DEBUG Event] photon={message.OperationCode} game={resolvedCode} ({eventCode}) keys=[{paramKeys}]");

        switch (eventCode)
        {
            case EventCode.NewCharacter:
                HandleNewCharacter(message.Parameters);
                break;

            case EventCode.Leave:
                HandlePlayerLeave(message.Parameters);
                break;

            case EventCode.CharacterEquipmentChanged:
                HandleEquipmentChanged(message.Parameters);
                break;

            case EventCode.AttackStart:
                HandleAttackStart(message.Parameters);
                break;

            case EventCode.CastStart:
                HandleCastStart(message.Parameters);
                break;

            case EventCode.CastFinish:
                HandleCastFinish(message.Parameters);
                break;

            case EventCode.CastHit:
            case EventCode.CastHits:
                HandleCastHit(message.Parameters, resolvedCode);
                break;

            case EventCode.ActiveSpellEffectsUpdate:
            case EventCode.PartyJoined:
            case EventCode.PartyPlayerJoined:
            case EventCode.Heartbeat:
            case EventCode.PositionSync:
                break;

            default:
                var valueDump = string.Join(", ", message.Parameters
                    .Where(kv => kv.Key != 252)
                    .OrderBy(kv => kv.Key)
                    .Select(kv =>
                    {
                        var v = kv.Value;
                        var s = v switch
                        {
                            null         => "null",
                            string str   => $"\"{(str.Length > 24 ? str[..24] + "…" : str)}\"",
                            int[] arr    => $"int[{arr.Length}]:{string.Join(",", arr.Take(4))}{(arr.Length > 4 ? "…" : "")}",
                            object?[] arr => $"obj[{arr.Length}]",
                            byte[] arr   => $"bytes[{arr.Length}]",
                            _            => v.ToString() ?? "?"
                        };
                        return $"[{kv.Key}:{v?.GetType().Name ?? "null"}]={s}";
                    }));
                Console.Error.WriteLine($"[DEBUG UNKNOWN={resolvedCode}] {valueDump}");
                break;
        }
    }

    private void HandleRequest(PhotonMessage message)
    {
        var opCode  = (OperationCode)message.OperationCode;
        var reqKeys = string.Join(",", message.Parameters.Keys.OrderBy(k => k));
        Console.Error.WriteLine($"[DEBUG Request] opCode={message.OperationCode} ({opCode}) keys=[{reqKeys}]");

        switch (opCode)
        {
            case OperationCode.CastStart:
                HandleLocalCastStart(message.Parameters);
                break;
        }
    }

    private void HandleResponse(PhotonMessage message) { }

    // ─── Game Events ──────────────────────────────────────────────────

    private void HandleNewCharacter(Dictionary<byte, object?> parameters)
    {
        try
        {
            int    playerId   = GetInt(parameters, PhotonParameterKeys.SourceId);
            string playerName = GetString(parameters, PhotonParameterKeys.PlayerName);
            string guildName  = GetString(parameters, PhotonParameterKeys.GuildName);
            int[]  equipment  = GetIntArray(parameters, PhotonParameterKeys.Equipment);

            if (playerId == 0 || string.IsNullOrEmpty(playerName))
                return;

            _playerTracker.AddOrUpdate(playerId, playerName, guildName, equipment);

            // Resolve item names for debug output
            var itemNames = ResolveEquipmentNames(equipment);

            _eventBus.EmitPlayerEntered(new PlayerEnteredEvent
            {
                PlayerId       = playerId,
                PlayerName     = playerName,
                GuildName      = guildName,
                Equipment      = equipment,
                EquipmentNames = itemNames,
                Timestamp      = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });

            Console.Error.WriteLine($"[Game] Player entered: {playerName} (ID: {playerId}) equipment: [{string.Join(", ", itemNames)}]");
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing NewCharacter: {ex.Message}");
        }
    }

    private void HandlePlayerLeave(Dictionary<byte, object?> parameters)
    {
        try
        {
            int playerId = GetInt(parameters, PhotonParameterKeys.SourceId);
            if (playerId == 0) return;

            _playerTracker.Remove(playerId);

            _eventBus.EmitPlayerLeft(new PlayerLeftEvent
            {
                PlayerId  = playerId,
                Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing Leave: {ex.Message}");
        }
    }

    private void HandleEquipmentChanged(Dictionary<byte, object?> parameters)
    {
        try
        {
            int   playerId  = GetInt(parameters, PhotonParameterKeys.SourceId);
            int[] equipment = GetIntArray(parameters, PhotonParameterKeys.Equipment);

            if (playerId == 0) return;

            _playerTracker.UpdateEquipment(playerId, equipment);

            var itemNames = ResolveEquipmentNames(equipment);

            _eventBus.EmitEquipmentChanged(new EquipmentChangedEvent
            {
                PlayerId       = playerId,
                Equipment      = equipment,
                EquipmentNames = itemNames,
                Timestamp      = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing EquipmentChanged: {ex.Message}");
        }
    }

    private void HandleCastStart(Dictionary<byte, object?> parameters)
    {
        try
        {
            var paramDump = BuildParamDump(parameters);
            Console.Error.WriteLine($"[DEBUG CastStart] {paramDump}");

            int sourceId          = GetInt(parameters, PhotonParameterKeys.SourceId);
            int spellId           = GetInt(parameters, PhotonParameterKeys.SpellId);
            int cooldownFromPacket = GetInt(parameters, PhotonParameterKeys.CooldownDuration);

            if (sourceId == 0 || spellId == 0) return;

            var player = _playerTracker.Get(sourceId);
            if (player == null) return;

            EmitAbilityUsed(sourceId, player.Name, spellId, cooldownFromPacket, player.Equipment);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing CastStart event: {ex.Message}");
        }
    }

    private void HandleCastFinish(Dictionary<byte, object?> parameters)
    {
        var paramDump = BuildParamDump(parameters);
        Console.Error.WriteLine($"[DEBUG CastFinish] {paramDump}");
    }

    /// <summary>
    /// CastHit fires per-target. Contains spellId at key 5 (confirmed from training dummies).
    /// Useful to discover spell IDs via combat, even before CastStart is confirmed.
    /// </summary>
    private void HandleCastHit(Dictionary<byte, object?> parameters, short resolvedCode)
    {
        var paramDump = BuildParamDump(parameters);
        Console.Error.WriteLine($"[DEBUG CastHit code={resolvedCode}] {paramDump}");

        // key 5 = spellId confirmed (e.g. 6477 on training dummies)
        int spellId = GetInt(parameters, 5);
        if (spellId == 0) return;

        var spellInfo = _spellDb.GetById(spellId);
        if (spellInfo == null)
        {
            Console.Error.WriteLine($"[SpellMap] Observed unknown spellId={spellId} in CastHit — add to spells.json bySpellId");
        }
        else
        {
            Console.Error.WriteLine($"[SpellMap] CastHit spellId={spellId} → {spellInfo.Name} ({spellInfo.Slot})");
        }
    }

    /// <summary>
    /// Handles op=20 (CastStart) — client → server spell cast request.
    /// op=20 fires ONLY for spell abilities (Q/W/E/R/D/F), NOT for auto-attacks (op=19).
    /// This is how we confirm that a spellId is a real spell, not an auto-attack action ID.
    /// </summary>
    private void HandleLocalCastStart(Dictionary<byte, object?> parameters)
    {
        try
        {
            int spellId = GetInt(parameters, PhotonParameterKeys.SpellId);
            if (spellId == 0) return;

            // Record this as a confirmed spell (not auto-attack)
            _confirmedSpellIds.Add(spellId);
            _lastLocalSpellId = spellId;
            _lastLocalCastMs  = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            Console.Error.WriteLine($"[CastReq] Local cast: spellId={spellId} (confirmed ability)");

            // Also emit for the local player immediately (sourceId=0 means "local, unresolved")
            // The game=18 event that follows will identify the real sourceId.
            if (_localPlayerId > 0)
            {
                var player = _playerTracker.Get(_localPlayerId);
                if (player != null)
                    EmitAbilityUsed(_localPlayerId, player.Name, spellId, 0, player.Equipment);
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing local CastStart: {ex.Message}");
        }
    }

    // ─── game=18 AttackStart — main spell detection ──────────────────

    /// <summary>
    /// Handles game=18 (AttackStart) — fires for both auto-attacks and spell abilities.
    ///
    /// Observed parameters:
    ///   key 0 = sourceId (entity who cast)
    ///   key 2 = spellId / actionId (Int16)
    ///   key 3 = Byte (hypothesis: slot index? Or just a counter)
    ///   key 5 = Int64 timestamp (server-relative)
    ///
    /// Auto-attacks: key 2 increments each time (sequential action ID).
    /// Spell abilities: key 2 = constant (real spell ID, confirmed via op=20).
    ///
    /// We only process spellIds confirmed via op=20 (CastStart request) to avoid
    /// treating auto-attack action IDs as spell IDs.
    /// For OTHER players: if we've already learned a spellId from the local player,
    /// it applies globally.
    /// </summary>
    private void HandleAttackStart(Dictionary<byte, object?> parameters)
    {
        try
        {
            int sourceId = GetInt(parameters, 0);
            int spellId  = GetInt(parameters, PhotonParameterKeys.SpellId);   // key 2
            byte slotByte = GetByte(parameters, 3);

            if (sourceId == 0 || spellId == 0) return;

            var player = _playerTracker.Get(sourceId);
            if (player == null) return;

            // ── Identify local player: correlate op=20 → game=18 timing ──
            if (_localPlayerId == 0 &&
                spellId == _lastLocalSpellId &&
                _lastLocalCastMs > 0)
            {
                long elapsed = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - _lastLocalCastMs;
                if (elapsed < 500)
                {
                    _localPlayerId = sourceId;
                    Console.Error.WriteLine(
                        $"[Game] LOCAL PLAYER identified: {player.Name} (ID: {sourceId})");
                }
            }

            // ── Filter: only process confirmed spells (seen in op=20) ──
            // If not yet confirmed, check if we already know it from bySpellId (learned previously)
            bool isConfirmed = _confirmedSpellIds.Contains(spellId);
            bool isKnown     = _spellDb.GetById(spellId) != null;

            if (!isConfirmed && !isKnown)
            {
                // Unknown spellId — probably an auto-attack action ID, skip silently
                return;
            }

            // ── Lookup cooldown via three-tier strategy ──
            var spellInfo = _spellDb.GetById(spellId);

            if (spellInfo == null && isConfirmed)
            {
                // Confirmed spell but not yet in database — try to auto-learn from equipment
                spellInfo = TryLearnFromEquipment(spellId, slotByte, player.Equipment);
            }

            int    cooldownMs  = spellInfo?.CooldownMs ?? 0;
            string abilityName = spellInfo?.Name       ?? $"Spell_{spellId}";
            string slot        = spellInfo?.Slot       ?? "?";

            _eventBus.EmitAbilityUsed(new AbilityUsedEvent
            {
                PlayerId    = sourceId,
                PlayerName  = player.Name,
                SpellId     = spellId,
                AbilityName = abilityName,
                Slot        = slot,
                CooldownMs  = cooldownMs,
                Timestamp   = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Game] Error parsing AttackStart: {ex.Message}");
        }
    }

    /// <summary>
    /// Attempt to auto-learn a spell ID by matching against the player's equipped items.
    ///
    /// Equipment array indices (Albion standard):
    ///   [0] = MainHand (weapon)  → Q, W, E spells
    ///   [1] = OffHand
    ///   [2] = Head               → D spell
    ///   [3] = Armor/Chest        → R spell
    ///   [4] = Shoes              → F spell
    ///   [5] = Cape
    ///   [6] = Mount
    ///
    /// Strategy:
    ///   1. If slotByte (key 3) is 0-6, try as slot index against equipment → highest confidence
    ///   2. For D/R/F items: each has exactly one active spell → unambiguous
    ///   3. If weapon has only one spell total → unambiguous
    ///   4. Otherwise: log candidates, don't learn (too risky)
    /// </summary>
    private SpellDatabase.SpellInfo? TryLearnFromEquipment(int spellId, byte slotByte, int[] equipment)
    {
        if (equipment == null || equipment.Length < 5) return null;

        // ── Strategy 1: slotByte as slot index ──────────────────────────
        // Hypothesis: key 3 maps directly to a slot. Try both 1-indexed and 0-indexed.
        if (slotByte <= 6)
        {
            // 1-indexed: Q=1, W=2, E=3, D=4, R=5, F=6
            var slot1 = SlotByteToSlot1(slotByte);
            if (slot1 != null)
            {
                var result = TryMatchSlot(spellId, slot1.Value.eqIdx, slot1.Value.slot, equipment);
                if (result != null)
                {
                    Console.Error.WriteLine(
                        $"[SpellLearn] key3={slotByte} → slot={slot1.Value.slot} (1-indexed hypothesis)");
                    return result;
                }
            }

            // 0-indexed: Q=0, W=1, E=2, D=3, R=4, F=5
            var slot0 = SlotByteToSlot0(slotByte);
            if (slot0 != null)
            {
                var result = TryMatchSlot(spellId, slot0.Value.eqIdx, slot0.Value.slot, equipment);
                if (result != null)
                {
                    Console.Error.WriteLine(
                        $"[SpellLearn] key3={slotByte} → slot={slot0.Value.slot} (0-indexed hypothesis)");
                    return result;
                }
            }
        }

        // ── Strategy 2: check D/R/F unambiguously (one spell per piece) ──
        var drfSlots = new (int eqIdx, string slot)[] { (2, "D"), (3, "R"), (4, "F") };
        var candidates = new List<(string slot, SpellDatabase.SpellInfo info, string itemName)>();

        foreach (var (eqIdx, slot) in drfSlots)
        {
            if (eqIdx >= equipment.Length || equipment[eqIdx] == 0) continue;
            var item = _itemDb.GetItem(equipment[eqIdx]);
            if (item == null) continue;

            var info = _spellDb.GetByItem(item.BaseName, slot);
            if (info != null && info.CooldownMs > 0)
                candidates.Add((slot, info, item.BaseName));
        }

        // ── Strategy 3: weapon with single known spell ──
        if (equipment[0] != 0)
        {
            var weapon = _itemDb.GetItem(equipment[0]);
            if (weapon != null)
            {
                var weaponSlots = _spellDb.GetSlotsForItem(weapon.BaseName);
                if (weaponSlots != null)
                {
                    foreach (var kv in weaponSlots)
                        candidates.Add((kv.Key, kv.Value, weapon.BaseName));

                    // If weapon has exactly ONE spell total → unambiguous
                    if (weaponSlots.Count == 1)
                    {
                        var only = weaponSlots.First();
                        _spellDb.LearnSpellId(spellId, only.Value);
                        Console.Error.WriteLine(
                            $"[SpellLearn] Weapon {weapon.BaseName} has single spell → learned directly");
                        return only.Value;
                    }
                }
            }
        }

        // Too many candidates — log for debugging, don't auto-learn
        if (candidates.Count > 0)
        {
            var desc = string.Join(", ", candidates.Select(c => $"{c.slot}={c.info.Name}({c.info.CooldownMs}ms)@{c.itemName}"));
            Console.Error.WriteLine(
                $"[SpellLearn] spellId={spellId} key3={slotByte}: {candidates.Count} candidates: [{desc}]");
        }
        else
        {
            Console.Error.WriteLine(
                $"[SpellLearn] spellId={spellId} key3={slotByte}: no matching spells in equipped items");
        }

        return null;
    }

    private SpellDatabase.SpellInfo? TryMatchSlot(int spellId, int eqIdx, string slot, int[] equipment)
    {
        if (eqIdx >= equipment.Length || equipment[eqIdx] == 0) return null;

        var item = _itemDb.GetItem(equipment[eqIdx]);
        if (item == null) return null;

        var info = _spellDb.GetByItem(item.BaseName, slot);
        if (info == null || info.CooldownMs == 0) return null;

        _spellDb.LearnSpellId(spellId, info);
        return info;
    }

    private static (int eqIdx, string slot)? SlotByteToSlot1(byte b) => b switch
    {
        1 => (0, "Q"),   // weapon slot 1 (Q)
        2 => (0, "W"),   // weapon slot 2 (W)
        3 => (0, "E"),   // weapon slot 3 (E)
        4 => (2, "D"),   // head
        5 => (3, "R"),   // armor
        6 => (4, "F"),   // shoes
        _ => null
    };

    private static (int eqIdx, string slot)? SlotByteToSlot0(byte b) => b switch
    {
        0 => (0, "Q"),
        1 => (0, "W"),
        2 => (0, "E"),
        3 => (2, "D"),
        4 => (3, "R"),
        5 => (4, "F"),
        _ => null
    };

    private void TrackSpellObservation(int sourceId, int spellId)
    {
        Console.Error.WriteLine(
            $"[SpellTrack] Unresolved spellId={spellId} from entity={sourceId}");
    }

    // ─── Shared ability emit logic ────────────────────────────────────

    private void EmitAbilityUsed(int sourceId, string playerName, int spellId, int cooldownFromPacket, int[] equipment)
    {
        // Strategy 1: direct spell ID lookup
        var spellInfo = _spellDb.GetById(spellId);

        // Strategy 2: item+slot lookup (for future use when we know the slot from packet)
        // Currently we don't have a reliable slot field — kept as extension point.
        // When AlbionCodes.cs identifies the slot key, call:
        //   string slot = GetSlotFromParams(parameters);
        //   spellInfo ??= FindSpellByEquipment(equipment, slot);

        // Strategy 3: cooldown from packet (key 3) is always reliable
        int cooldownMs = cooldownFromPacket > 0 ? cooldownFromPacket
                       : spellInfo?.CooldownMs ?? 0;

        string abilityName = spellInfo?.Name ?? $"Spell_{spellId}";
        string slot        = spellInfo?.Slot ?? "?";

        _eventBus.EmitAbilityUsed(new AbilityUsedEvent
        {
            PlayerId    = sourceId,
            PlayerName  = playerName,
            SpellId     = spellId,
            AbilityName = abilityName,
            Slot        = slot,
            CooldownMs  = cooldownMs,
            Timestamp   = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        });
    }

    // ─── Item+Slot helper (used when slot is known from packet) ───────

    /// <summary>
    /// Try to find spell info by scanning a player's equipment for a matching slot.
    /// Useful when we know the slot (Q/W/E/R/F/D) but not the exact spell ID.
    /// Checks all equipped items and returns the first match for the given slot.
    /// </summary>
    private SpellDatabase.SpellInfo? FindSpellByEquipment(int[] equipment, string slot)
    {
        foreach (int itemId in equipment)
        {
            var item = _itemDb.GetItem(itemId);
            if (item == null) continue;

            var spell = _spellDb.GetByItem(item.BaseName, slot);
            if (spell != null) return spell;
        }
        return null;
    }

    // ─── Equipment name resolution ────────────────────────────────────

    private string[] ResolveEquipmentNames(int[] equipment)
    {
        return equipment.Select(id =>
        {
            if (id == 0) return "";
            var item = _itemDb.GetItem(id);
            return item?.UniqueName ?? $"item_{id}";
        }).ToArray();
    }

    // ─── Parameter helpers ────────────────────────────────────────────

    private static string BuildParamDump(Dictionary<byte, object?> parameters)
    {
        return string.Join(", ", parameters.Select(kv =>
        {
            var v = kv.Value;
            var s = v switch
            {
                null          => "null",
                string str    => $"\"{(str.Length > 24 ? str[..24] + "…" : str)}\"",
                int[] arr     => $"int[{arr.Length}]:{string.Join(",", arr.Take(4))}",
                object?[] arr => $"obj[{arr.Length}]",
                byte[] arr    => $"bytes[{arr.Length}]",
                _             => v.ToString() ?? "?"
            };
            return $"[{kv.Key}:{v?.GetType().Name ?? "null"}]={s}";
        }));
    }

    private static int GetInt(Dictionary<byte, object?> parameters, byte key)
    {
        if (!parameters.TryGetValue(key, out var value) || value == null) return 0;
        return value switch
        {
            int i   => i,
            short s => s,
            byte b  => b,
            long l  => (int)l,
            _       => 0
        };
    }

    private static string GetString(Dictionary<byte, object?> parameters, byte key)
    {
        if (!parameters.TryGetValue(key, out var value)) return "";
        return value as string ?? "";
    }

    private static byte GetByte(Dictionary<byte, object?> parameters, byte key)
    {
        if (!parameters.TryGetValue(key, out var value) || value == null) return 0;
        return value switch
        {
            byte b  => b,
            short s => (byte)s,
            int i   => (byte)i,
            _       => 0
        };
    }

    private static int[] GetIntArray(Dictionary<byte, object?> parameters, byte key)
    {
        if (!parameters.TryGetValue(key, out var value) || value == null) return Array.Empty<int>();
        return value switch
        {
            int[]     arr    => arr,
            object?[] objArr => objArr.Where(o => o != null).Select(o => Convert.ToInt32(o)).ToArray(),
            _                => Array.Empty<int>()
        };
    }
}
