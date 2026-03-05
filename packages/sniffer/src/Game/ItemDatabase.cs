using System.Text.Json;

namespace AlbionSniffer.Game;

/// <summary>
/// Maps Albion Online numeric item IDs (from equipment packets) to item unique names.
///
/// Data source: data/generated/items.json — generated from ao-bin-dumps
/// https://github.com/broderickhyman/ao-bin-dumps
///
/// Format of items.json:
/// { "byId": { "12345": "T4_MAIN_HOLYSTAFF", ... } }
///
/// The numeric IDs correspond to the "Index" field in ao-bin-dumps formatted/items.json.
/// These are the same IDs sent in the equipment int[] arrays in Photon packets.
/// </summary>
public class ItemDatabase
{
    /// <summary>Full unique name including tier, e.g. "T4_MAIN_HOLYSTAFF".</summary>
    public record ItemInfo(int Id, string UniqueName, string BaseName, int Tier);

    private readonly Dictionary<int, ItemInfo> _byId = new();
    private bool _loaded;

    public ItemDatabase(string? dataDir = null)
    {
        TryLoad(dataDir);
    }

    /// <summary>
    /// Resolve a numeric item ID to its unique name.
    /// Returns null if the item is not in the database (unknown item).
    /// </summary>
    public ItemInfo? GetItem(int itemId)
    {
        _byId.TryGetValue(itemId, out var info);
        return info;
    }

    /// <summary>
    /// Resolve the base item type used as key in spells.json byItem.
    /// Strips the tier prefix: "T4_MAIN_HOLYSTAFF" → "MAIN_HOLYSTAFF".
    /// </summary>
    public static string StripTier(string uniqueName)
    {
        if (uniqueName.Length > 2 && uniqueName[0] == 'T' && char.IsDigit(uniqueName[1]) && uniqueName[2] == '_')
            return uniqueName[3..];
        return uniqueName;
    }

    /// <summary>
    /// Extract tier number from unique name: "T4_..." → 4. Returns 0 if unknown.
    /// </summary>
    public static int ExtractTier(string uniqueName)
    {
        if (uniqueName.Length > 2 && uniqueName[0] == 'T' && char.IsDigit(uniqueName[1]) && uniqueName[2] == '_')
            return int.Parse(uniqueName[1].ToString());
        return 0;
    }

    public int Count => _byId.Count;

    private void TryLoad(string? dataDir)
    {
        var paths = BuildSearchPaths(dataDir, "items.json");

        foreach (var path in paths)
        {
            if (!File.Exists(path)) continue;

            try
            {
                var json = File.ReadAllText(path);
                var doc = JsonDocument.Parse(json);

                if (!doc.RootElement.TryGetProperty("byId", out var byId))
                {
                    Console.Error.WriteLine($"[ItemDB] {path}: missing 'byId' key");
                    continue;
                }

                foreach (var prop in byId.EnumerateObject())
                {
                    if (!int.TryParse(prop.Name, out int itemId)) continue;

                    var uniqueName = prop.Value.ValueKind == JsonValueKind.String
                        ? prop.Value.GetString() ?? ""
                        : prop.Value.TryGetProperty("uniqueName", out var un) ? un.GetString() ?? "" : "";

                    if (string.IsNullOrEmpty(uniqueName)) continue;

                    _byId[itemId] = new ItemInfo(
                        Id: itemId,
                        UniqueName: uniqueName,
                        BaseName: StripTier(uniqueName),
                        Tier: ExtractTier(uniqueName)
                    );
                }

                _loaded = true;
                Console.Error.WriteLine($"[ItemDB] Loaded {_byId.Count} items from {path}");
                return;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[ItemDB] Failed to load {path}: {ex.Message}");
            }
        }

        if (!_loaded)
            Console.Error.WriteLine("[ItemDB] No items.json found — item names will be unresolved.");
    }

    private static IEnumerable<string> BuildSearchPaths(string? dataDir, string fileName)
    {
        if (!string.IsNullOrEmpty(dataDir))
            yield return Path.Combine(dataDir, fileName);

        // Relative to executable: go up to project root, then into data/generated
        var exeDir = AppContext.BaseDirectory;
        yield return Path.Combine(exeDir, "data", "generated", fileName);
        yield return Path.Combine(exeDir, "..", "..", "..", "..", "..", "data", "generated", fileName);
        yield return Path.Combine(exeDir, "generated", fileName);
        yield return Path.Combine(exeDir, fileName);
    }
}
