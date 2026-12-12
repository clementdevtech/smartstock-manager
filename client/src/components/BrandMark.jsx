export default function BrandMark({ alt = "SmartStock", className = "" }) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}logo.png`}
      alt={alt}
      className={`shrink-0 rounded-xl bg-white object-contain ${className}`}
    />
  );
}
