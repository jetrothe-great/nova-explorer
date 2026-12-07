// api/roblox.js — NOVA Explorer backend (Vercel serverless function)
const { randomUUID } = require("crypto");

async function getJson(url, options) {
  const r = await fetch(url, options);
  if (!r.ok) throw new Error("Roblox answered with status " + r.status);
  return r.json();
}

const tryJson = (url) => getJson(url).catch(() => null);

function thumbMap(res) {
  const map = {};
  ((res && res.data) || []).forEach((t) => (map[t.targetId] = t.imageUrl || ""));
  return map;
}

async function searchUsers(q) {
  const d = await getJson(
    "https://users.roblox.com/v1/users/search?limit=10&keyword=" + encodeURIComponent(q)
  );
  const users = d.data || [];
  const ids = users.map((u) => u.id);
  const thumbs = ids.length
    ? thumbMap(await tryJson("https://thumbnails.roblox.com/v1/users/avatar-headshot?size=150x150&format=Png&userIds=" + ids.join(",")))
    : {};
  return {
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      displayName: u.displayName,
      verified: !!u.hasVerifiedBadge,
      avatar: thumbs[u.id] || "",
    })),
  };
}

async function getProfile(id) {
  const base = "https://";
  const [user, friends, followers, following, avatar, games] = await Promise.all([
    getJson(base + "users.roblox.com/v1/users/" + id),
    tryJson(base + "friends.roblox.com/v1/users/" + id + "/friends/count"),
    tryJson(base + "friends.roblox.com/v1/users/" + id + "/followers/count"),
    tryJson(base + "friends.roblox.com/v1/users/" + id + "/followings/count"),
    tryJson(base + "thumbnails.roblox.com/v1/users/avatar?size=420x420&format=Png&userIds=" + id),
    tryJson(base + "games.roblox.com/v2/users/" + id + "/games?limit=6"),
  ]);
  return {
    id: user.id,
    name: user.name,
    displayName: user.displayName,
    description: user.description || "",
    created: user.created,
    banned: !!user.isBanned,
    verified: !!user.hasVerifiedBadge,
    friends: friends ? friends.count : null,
    followers: followers ? followers.count : null,
    following: following ? following.count : null,
    avatar: avatar && avatar.data && avatar.data[0] ? avatar.data[0].imageUrl : "",
    games: ((games && games.data) || []).map((g) => ({
      name: g.name,
      visits: g.placeVisits,
      placeId: g.rootPlace ? g.rootPlace.id : null,
    })),
  };
}

async function searchGames(q) {
  const found = await getJson(
    "https://apis.roblox.com/search-api/omni-search?pageType=all&sessionId=" +
      randomUUID() + "&searchQuery=" + encodeURIComponent(q)
  );
  const universeIds = [];
  (found.searchResults || []).forEach((group) =>
    (group.contents || []).forEach((c) => {
      if (c.universeId && universeIds.length < 12 && !universeIds.includes(c.universeId))
        universeIds.push(c.universeId);
    })
  );
  if (!universeIds.length) return { games: [] };
  const list = universeIds.join(",");
  const [details, icons] = await Promise.all([
    getJson("https://games.roblox.com/v1/games?universeIds=" + list),
    tryJson("https://thumbnails.roblox.com/v1/games/icons?size=256x256&format=Png&universeIds=" + list),
  ]);
  const iconMap = thumbMap(icons);
  return {
    games: (details.data || []).map((g) => ({
      id: g.id,
      placeId: g.rootPlaceId,
      name: g.name,
      description: g.description || "",
      creator: g.creator ? g.creator.name : "Unknown",
      playing: g.playing,
      visits: g.visits,
      favorites: g.favoritedCount,
      genre: g.genre,
      icon: iconMap[g.id] || "",
    })),
  };
}

module.exports = async (req, res) => {
  const { action, q, id } = req.query;
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
  try {
    if (action === "search-users" && q && q.length <= 50) return res.json(await searchUsers(q.trim()));
    if (action === "search-games" && q && q.length <= 80) return res.json(await searchGames(q.trim()));
    if (action === "profile" && /^\d{1,15}$/.test(id || "")) return res.json(await getProfile(id));
    return res.status(400).json({ error: "Invalid request." });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
