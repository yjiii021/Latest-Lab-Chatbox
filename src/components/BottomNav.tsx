import { Link, useRouterState } from "@tanstack/react-router";
import { MessageCircle, NotebookPen } from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";

export function BottomNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isChats = path === "/" || path.startsWith("/chat");
  const isNotes = path.startsWith("/notes");

  return (
    <nav className="sticky bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex max-w-3xl items-center justify-around px-4 py-2">
        <Link
          to="/"
          className={`flex h-12 min-w-20 flex-col items-center justify-center rounded-2xl px-4 transition ${
            isChats ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <MessageCircle className="h-5 w-5" />
          <span className="text-xs">Chats</span>
        </Link>
        <Link
          to="/notes"
          className={`flex h-12 min-w-20 flex-col items-center justify-center rounded-2xl px-4 transition ${
            isNotes ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <NotebookPen className="h-5 w-5" />
          <span className="text-xs">Notes</span>
        </Link>
        <ThemeToggle />
      </div>
    </nav>
  );
}
