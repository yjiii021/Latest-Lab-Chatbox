import { useEffect, useState } from "react";
import { applyTheme, getInitialTheme } from "@/lib/theme";
import { ensureSession } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { BottomNav } from "./BottomNav";

export function AppLayout({
  children,
  chatMode = false,
}: {
  children: React.ReactNode;
  chatMode?: boolean;
}) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    applyTheme(getInitialTheme());
    ensureSession()
      .then(async () => {
        const tick = async () => {
          const { data } = await supabase.auth.getUser();
          if (data.user) {
            await supabase
              .from("profiles")
              .update({ last_seen_at: new Date().toISOString() })
              .eq("id", data.user.id);
          }
        };
        tick();
        const id = setInterval(tick, 20000);
        setReady(true);
        return () => clearInterval(id);
      })
      .catch((e) => console.error("auth failed", e));
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-pulse rounded-2xl gradient-primary shadow-glow" />
      </div>
    );
  }

  if (chatMode) {
    return (
      <div className="flex flex-col bg-background" style={{ height: "100dvh" }}>
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col min-h-0">
          {children}
        </div>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">{children}</div>
      <BottomNav />
    </div>
  );
}
