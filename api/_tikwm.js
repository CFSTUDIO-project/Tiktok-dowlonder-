/* TikWM response handling shared by the API routes (underscore = not a route). */

export const FREE_ORIGIN = "https://www.tikwm.com";

export const MEDIA_DOMAINS = [
  "tikwm.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com",
  "tiktokcdn.net", "tokcdn.com", "tiktokv.com", "byteoversea.com",
  "ibytedtos.com", "ibyteimg.com", "byteimg.com"
];

export function isTikTokUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "tiktok.com" || host.endsWith(".tiktok.com");
  } catch {
    return false;
  }
}

export function asNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Accepts absolute or provider-relative URLs. Returns an https URL on a known media host, else null. */
export function safeMediaUrl(value, base = FREE_ORIGIN) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim(), base);
    if (parsed.protocol === "http:") parsed.protocol = "https:";
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    return MEDIA_DOMAINS.some((domain) => host === domain || host.endsWith("." + domain)) ? parsed.href : null;
  } catch {
    return null;
  }
}

const text = (value, fallback = "") => (typeof value === "string" ? value : fallback);

/** Turns a TikWM `data` object into what the page needs. Returns null when nothing can be downloaded. */
export function normalizeVideo(video) {
  if (!video || typeof video !== "object") return null;
  const author = video.author || {};
  const musicInfo = video.music_info || {};

  const media = {
    standard: safeMediaUrl(video.play),
    hd: safeMediaUrl(video.hdplay),
    watermarked: safeMediaUrl(video.wmplay),
    music: safeMediaUrl(video.music) || safeMediaUrl(musicInfo.play)
  };

  const images = (Array.isArray(video.images) ? video.images : [])
    .map((item) => (typeof item === "string" ? item : item?.url || item?.image_url || item?.src))
    .map((item) => safeMediaUrl(item))
    .filter(Boolean)
    .slice(0, 50);

  const livePhotos = (Array.isArray(video.live_photo) ? video.live_photo : [])
    .map((item, index) => {
      if (!item || typeof item === "string") return null;
      const imageUrl = safeMediaUrl(item.image || item.image_url || item.photo) || images[index] || null;
      const videoUrl = safeMediaUrl(item.video || item.video_url || item.motion || item.play);
      return imageUrl && videoUrl ? { imageUrl, videoUrl } : null;
    })
    .filter(Boolean);

  if (!media.standard && !media.hd && !media.watermarked && images.length === 0) return null;

  return {
    id: String(video.id || video.aweme_id || ""),
    title: text(video.title, "Video TikTok"),
    cover: safeMediaUrl(video.cover),
    originCover: safeMediaUrl(video.origin_cover),
    duration: asNumber(video.duration),
    size: asNumber(video.size),
    hdSize: asNumber(video.hd_size),
    createdAt: asNumber(video.create_time),
    region: text(video.region),
    stats: {
      plays: asNumber(video.play_count),
      likes: asNumber(video.digg_count),
      comments: asNumber(video.comment_count),
      shares: asNumber(video.share_count),
      saves: asNumber(video.collect_count),
      downloads: asNumber(video.download_count)
    },
    author: {
      name: text(author.nickname, "Kreator TikTok"),
      username: text(author.unique_id),
      avatar: safeMediaUrl(author.avatar) || ""
    },
    musicInfo: {
      title: text(musicInfo.title, "Suara asli"),
      author: text(musicInfo.author)
    },
    media,
    type: images.length && !media.standard && !media.hd && !media.watermarked ? "photo" : "video",
    images,
    livePhotos
  };
}

export function quotaFrom(headers) {
  const read = (name) => asNumber(headers?.get?.(name));
  return {
    minuteLimit: read("x-ratelimit-limit"),
    minuteRemaining: read("x-ratelimit-remaining"),
    minuteResetSeconds: read("x-ratelimit-reset"),
    periodLimit: read("x-ratelimit-quota-limit"),
    periodRemaining: read("x-ratelimit-quota-remaining"),
    periodResetSeconds: read("x-ratelimit-quota-reset")
  };
}
