namespace AlbionSniffer.Photon;

/// <summary>
/// Albion Online operation codes (client → server requests).
/// These are sent as Photon OperationRequest packets.
/// 
/// Source: Reverse-engineered from game client via Il2CppDumper.
/// Community references: AlbionTracker, albion-network, AlbionPacketHandler.
/// 
/// IMPORTANT: These codes shift with game patches. When Albion updates,
/// use Il2CppDumper on GameAssembly.dll + global-metadata.dat to extract
/// current values. The enum ordering/values below are from a reference
/// point and need validation against the current game version.
/// </summary>
public enum OperationCode : short
{
    Unused = 0,
    Ping = 1,
    Join = 2,
    CreateAccount = 3,
    Login = 4,
    SendCrashLog = 5,
    CreateCharacter = 6,
    DeleteCharacter = 7,
    SelectCharacter = 8,
    RedeemKeycode = 9,
    GetGameServerByCluster = 10,
    GetSubscriptionDetails = 11,
    GetActiveSubscription = 12,
    GetSubscriptionUrl = 13,
    GetPurchaseGoldUrl = 14,
    GetBuyTrialDetails = 15,
    GetReferralSeasonDetails = 16,
    GetAvailableTrialKeys = 17,
    Move = 18,
    AttackStart = 19,
    CastStart = 20,          // ← KEY: Player initiates spell cast
    CastCancel = 21,          // ← Player cancels cast
    TerminateToggleSpell = 22,
    ChannelingCancel = 23,
    AttackBuildingStart = 24,
    InventoryDestroyItem = 25,
    InventoryMoveItem = 26,
    InventorySplitStack = 27,
    ChangeCluster = 28,
    ConsoleCommand = 29,
    ChatMessage = 30,
    ReportClientError = 31,
    RegisterToObject = 32,
    UnRegisterFromObject = 33,
    CraftBuildingChangeSettings = 34,
    CraftBuildingTakeMoney = 35,
    RepairBuildingSubmitRepairItem = 36,
    UseShrines = 37,
    UseItem = 38,
    FishingStart = 39,
    FishingCasting = 40,
    FishingCatch = 41,
    FishingPull = 42,
    FishingGiveLine = 43,
    FishingFinish = 44,
    EquipItem = 45,
    // ... continues with more opcodes
}

/// <summary>
/// Albion Online event codes (server → client events).
/// These are pushed from the server as Photon EventData packets.
///
/// CRITICAL: The real game event code is stored in parameter key 252,
/// NOT in the Photon EventData header byte.
/// The Photon header byte is a low-level channel code (typically 1).
/// Exceptions (no key 252, photon code used directly):
///   - code 2 = Heartbeat
///   - code 3 = PositionSync (packed movement data, ~10Hz, NOT JoinFinished)
///
/// CONFIRMED from live traffic:
///   Leave = 1 ✓ (key 0=SourceId)
///   CharacterEquipmentChanged = 20 ✓
///   PartyChangedOrder = 104 ✓ (key 1=PlayerName string visible)
///
/// UNCONFIRMED / PENDING COMBAT TEST:
///   NewCharacter = 13 (need to verify, game=11 is suspected batch entity update)
///   CastStart = 47 (need actual spell cast to confirm)
///   CastFinish = 50 (need actual spell cast to confirm)
///
/// OBSERVED BUT UNMAPPED (from live traffic):
///   game=3  = PositionSync (no key 252, sent unreliable @10Hz, keys=[0:Int64,1:bytes[30]])
///   game=6  = DamageDealt (keys=[0:entityId,1:pos,2:Single dmg,3:Single curHP,4:Byte,5:attackType,6:casterId,7:spellId])
///             HP at key 3 decreasing confirms damage: 9948→9844→8182 etc.
///   game=7  = MultiTargetHitUpdate (all arrays — AoE multi-target result)
///   game=8  = EntityUpdate (x/y as Singles, entity ID, action seq ID)
///   game=11 = BatchEntityUpdate (arrays of entity data, grows with entity count)
///   game=14 = CastHit — fires PER TARGET HIT by spell:
///             [0:casterId, 1:targetEntityId, 2:position, 4:targetEntityId, 5:spellId=6477, 7:casterId, 8:hitCounter, 9:Byte]
///             key 8 increments per target (confirmed: 1→11 for 11 training dummy targets AoE)
///             key 5 = SpellId (e.g. 6477 is confirmed spell used on dummies)
///   game=18 = AttackStart / CastStart(?):
///             for auto-attacks: key 2 = sequential action ID (2923, 2933...)
///             for spell abilities: key 2 = SPELL ID (e.g. 6477)
///             key 3 = Byte counter, key 5 = Int64 timestamp
///             DOES THIS = CastStart? Need cooldown field to confirm
///   game=19 = AttackResult
///   game=21 = AttackEnd variant
///   game=22 = AttackEnd variant
///   game=30 = FameGain/KillAnnouncement (key 5=PlayerName string)
///   game=113= HealthRelated (Single value = max or current HP value)
///   game=160= EntityPositionAck (two Int32 values)
///   game=246= BulkEntityUpdate
///   game=273= StatusBit (Byte+Int16)
/// </summary>
public enum EventCode : short
{
    Unused = 0,
    Leave = 1,                  // CONFIRMED ✓
    Heartbeat = 2,              // No key 252, high frequency, filtered
    PositionSync = 3,           // No key 252, packed position data @10Hz (was wrongly "JoinFinished")
    Move = 4,
    // ...
    NewCharacter = 13,          // UNCONFIRMED — need combat test
    // ...
    AttackStart = 18,           // OBSERVED ✓ fires for auto-attacks + spell casts
                                //   key 0 = sourceId, key 2 = spellId (Int16), key 3 = Byte (slot?), key 5 = Int64 ts
                                //   Auto-attacks: key 2 increments; Spells: key 2 = constant spellId
    // ...
    CharacterEquipmentChanged = 20, // CONFIRMED ✓
    // ...
    AttackCast = 43,
    // ...
    CastStart = 47,             // UNCONFIRMED — need combat test (spell Q/W/E/R/F/D)
    CastCancel = 48,
    CastTimeUpdate = 49,
    CastFinish = 50,            // UNCONFIRMED — need combat test
    CastHit = 51,
    CastHits = 52,
    ChannelingEnd = 53,
    // ...
    ActiveSpellEffectsUpdate = 58,
    // ...
    HealthUpdate = 78,
    // ...
    RegenerationHealthChanged = 82,
    // ...
    PartyJoined = 100,
    PartyDisbanded = 101,
    PartyPlayerJoined = 102,
    PartyPlayerLeft = 103,
    PartyChangedOrder = 104,    // CONFIRMED ✓ (key 1=PlayerName string)
    PartyLootSettingChanged = 105,
    PartySilverGained = 106,
    // ...
    NewLoot = 110,
    // ...
    InCombatStateUpdate = 148,
    // ...
}

/// <summary>
/// Photon parameter keys used in Albion messages.
/// When parsing EventData or OperationRequest parameters,
/// these keys identify what each value represents.
/// </summary>
public static class PhotonParameterKeys
{
    // Standard Photon keys
    public const byte EventCode_Key = 252;
    public const byte OperationCode_Key = 253;

    // Albion-specific keys commonly found in parameters
    // These map to Dictionary<byte, object> in Photon data
    public const byte SourceId = 0;       // Entity ID of who did the action
    public const byte TargetId = 1;       // Target entity ID
    public const byte SpellId = 2;        // Spell/ability identifier
    public const byte CooldownDuration = 3;
    public const byte Position = 4;
    public const byte PlayerName = 5;
    public const byte GuildName = 8;
    public const byte Equipment = 9;      // int[] of item IDs
    public const byte HealthValue = 10;
}
