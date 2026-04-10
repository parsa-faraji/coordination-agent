import { redirect } from "next/navigation";

export default function RootPage() {
  // Middleware handles auth check — if we reach here, user is authenticated
  redirect("/inbox");
}
