namespace AlbionSniffer.Game;

/// <summary>
/// Tracks players that are currently visible in the game world.
/// Maintains a mapping from entity ID to player info so we can
/// attribute events (like spell casts) to named players.
/// </summary>
public class PlayerTracker
{
    private readonly Dictionary<int, TrackedPlayer> _players = new();
    private readonly object _lock = new();

    public class TrackedPlayer
    {
        public int Id { get; init; }
        public string Name { get; set; } = "";
        public string GuildName { get; set; } = "";
        public int[] Equipment { get; set; } = Array.Empty<int>();
        public DateTime FirstSeen { get; init; } = DateTime.UtcNow;
        public DateTime LastSeen { get; set; } = DateTime.UtcNow;
    }

    public void AddOrUpdate(int playerId, string name, string guildName, int[] equipment)
    {
        lock (_lock)
        {
            if (_players.TryGetValue(playerId, out var existing))
            {
                existing.Name = name;
                existing.GuildName = guildName;
                existing.Equipment = equipment;
                existing.LastSeen = DateTime.UtcNow;
            }
            else
            {
                _players[playerId] = new TrackedPlayer
                {
                    Id = playerId,
                    Name = name,
                    GuildName = guildName,
                    Equipment = equipment
                };
            }
        }
    }

    public void UpdateEquipment(int playerId, int[] equipment)
    {
        lock (_lock)
        {
            if (_players.TryGetValue(playerId, out var player))
            {
                player.Equipment = equipment;
                player.LastSeen = DateTime.UtcNow;
            }
        }
    }

    public TrackedPlayer? Get(int playerId)
    {
        lock (_lock)
        {
            _players.TryGetValue(playerId, out var player);
            return player;
        }
    }

    public void Remove(int playerId)
    {
        lock (_lock)
        {
            _players.Remove(playerId);
        }
    }

    public IReadOnlyList<TrackedPlayer> GetAll()
    {
        lock (_lock)
        {
            return _players.Values.ToList();
        }
    }

    /// <summary>
    /// Remove players not seen for more than the given duration.
    /// Called periodically to prevent memory buildup.
    /// </summary>
    public void PruneStale(TimeSpan maxAge)
    {
        lock (_lock)
        {
            var cutoff = DateTime.UtcNow - maxAge;
            var stale = _players.Where(kv => kv.Value.LastSeen < cutoff).Select(kv => kv.Key).ToList();
            foreach (var id in stale)
                _players.Remove(id);
        }
    }
}
