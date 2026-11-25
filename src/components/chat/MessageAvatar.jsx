import { useMediaUrl } from "../../hooks/useMediaUrl";

export default function MessageAvatar({ msg, campaignId }) {
  const image = msg?.sender?.image || {};
  const { url } = useMediaUrl(image.mediaId || null, image.url || null, campaignId);
  const resolvedUrl = image.url || url || null;

  if (resolvedUrl) {
    return (
      <img
        src={resolvedUrl}
        alt=""
        style={{
          width: "20px",
          height: "20px",
          borderRadius: "50%",
          objectFit: "cover"
        }}
      />
    );
  }

  const initial = (msg?.sender?.displayName || "P")
    .trim()
    .slice(0, 1)
    .toUpperCase();
  return (
    <div
      style={{
        width: "20px",
        height: "20px",
        borderRadius: "50%",
        background: "#02529c",
        color: "#ffffff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "11px",
        fontWeight: 800
      }}
    >
      {initial}
    </div>
  );
}
