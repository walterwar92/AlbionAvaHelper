# Albion Sniffer — Technical Documentation

## How It Works

The sniffer passively monitors network traffic between the Albion Online client and game servers. It does NOT modify any traffic or inject into the game process.

### Data Flow

```
Albion Client ←→ UDP:5056 ←→ Game Server
         ↓ (passive capture via Npcap)
   PacketCapture.cs
         ↓ (extract UDP payload)
   PhotonDecoder.cs
         ↓ (parse Protocol16 binary format)
   AlbionEventHandler.cs
         ↓ (route by event/operation code)
   EventBus → NDJSON stdout → Electron App
```

### Photon Protocol16 Format

Albion uses the Photon Engine for networking. The binary protocol structure:

**Packet Header (12 bytes):**
```
[PeerID: 2B][CrcEnabled: 1B][CommandCount: 1B][Timestamp: 4B][Challenge: 4B]
```

**Commands** (within the packet):
```
[Type: 1B][ChannelId: 1B][Flags: 1B][Reserved: 1B][Length: 4B][SeqNum: 4B][Payload...]
```

Command types we process:
- `6` = SendReliable — standard game messages
- `7` = SendUnreliable — position updates, etc.
- `8` = SendFragment — large messages split across packets

**Payload** contains Protocol16-serialized data with typed parameters.

### Key Event Codes for Cooldown Tracking

| Code | Name | Direction | Usage |
|------|------|-----------|-------|
| `20` (op) | CastStart | Client→Server | Local player initiates cast |
| `47` (evt) | CastStart | Server→Client | Any entity starts casting |
| `50` (evt) | CastFinish | Server→Client | Cast completed successfully |
| `48` (evt) | CastCancel | Server→Client | Cast was interrupted |
| `13` (evt) | NewCharacter | Server→Client | Player entity appeared |
| `1` (evt) | Leave | Server→Client | Entity left |
| `20` (evt) | EquipmentChanged | Server→Client | Player changed gear |

### Event Parameter Keys

Photon events contain `Dictionary<byte, object>` parameters:
- `0` = Source entity ID (who cast the spell)
- `2` = Spell ID (internal ability identifier)
- `5` = Player name
- `8` = Guild name
- `9` = Equipment array (item IDs)

## Updating Spell Data

Spell IDs change with game patches. To update:

### Method 1: ao-bin-dumps (Recommended)

The community maintains dumps of game data:
https://github.com/broderickhyman/ao-bin-dumps

1. Download the latest dump
2. Parse the XML item/spell files
3. Extract spell ID → name/cooldown mappings
4. Save as `spells.json` next to the sniffer executable

### Method 2: Il2CppDumper

For extracting directly from the game client:

1. Download Il2CppDumper
2. Input: `C:\AlbionOnline\game\GameAssembly.dll`
3. Metadata: `C:\AlbionOnline\game\Albion-Online_Data\il2cpp_data\Metadata\global-metadata.dat`
4. Look for spell/ability class definitions in the output
5. Extract operation codes and event codes

### Method 3: Wireshark Observation

1. Run Wireshark with filter `udp.port == 5056`
2. Use known abilities in-game
3. Observe the packet contents to identify spell IDs
4. Map them manually

## spells.json Format

```json
{
  "version": "1.0",
  "gameVersion": "26.010.1",
  "spells": {
    "12345": {
      "name": "Holy Heal",
      "slot": "Q",
      "cooldownMs": 15000,
      "category": "weapon_q",
      "itemType": "MAIN_HOLYSTAFF",
      "icon": "holy_heal"
    }
  }
}
```

## Building

```bash
# Debug build
dotnet build

# Release build (self-contained Windows x64)
dotnet publish -c Release -r win-x64 --self-contained

# Output: bin/Release/net8.0/win-x64/publish/AlbionSniffer.exe
```

## Requirements

- .NET 8.0 SDK
- Npcap (https://npcap.com) — install in WinPcap compatibility mode
- Run as Administrator (required for packet capture)

## Legality

SBI (Sandbox Interactive, Albion's developer) has confirmed that passive network
monitoring is allowed. Quote from their forum:

> "Our position is quite simple. As long as you just look and analyze we are ok
> with it. The moment you modify or manipulate something or somehow interfere
> with our services we will react."

This sniffer is read-only — it never modifies or sends any packets.
