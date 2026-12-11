import { AuthPage } from "@/components/AuthPage";

export default async function Login({ searchParams }: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  return <AuthPage mode="login" error={(await searchParams).error} />;
}
