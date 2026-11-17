import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TEGO",
    short_name: "TEGO",
    description: "Your Home. Your Intelligence.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f4f5",
    theme_color: "#3f3f46",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
