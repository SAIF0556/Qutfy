import App from "@/components/App";

// Target of the PWA share sheet (Android): /share?url=…&text=…&title=…
export default async function Share({
  searchParams,
}: {
  searchParams: Promise<{ url?: string; text?: string }>;
}) {
  const { url, text } = await searchParams;
  const found = url || /https?:\/\/\S+/.exec(text ?? "")?.[0] || text || "";
  return <App initialUrl={found} />;
}
