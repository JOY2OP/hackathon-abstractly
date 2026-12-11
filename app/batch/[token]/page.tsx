import { redirect } from "next/navigation";

export default async function BatchPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  redirect(`/?batch=${encodeURIComponent(token)}`);
}

