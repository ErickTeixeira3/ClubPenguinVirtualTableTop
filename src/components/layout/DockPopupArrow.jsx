export default function DockPopupArrow() {
  return (
    <div className="cp-hotbar-arrow">
      <svg width="18" height="10" viewBox="0 0 18 10" style={{ display: "block" }}>
        <polygon points="1,-2 17,-2 9,10" fill="#ffffff" />
        <polyline
          points="1,0 9,10 17,0"
          fill="none"
          stroke="#001b3a"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
