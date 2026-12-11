import { AuthPage } from "@/components/AuthPage";

export default async function SignUp({ searchParams }: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  return <AuthPage mode="signup" error={(await searchParams).error} />;
}
