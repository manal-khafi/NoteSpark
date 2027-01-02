import { useEffect } from "react";
import { Icon } from "./App";
import { t as tr, useI18n } from "./i18n";
import { useWorkspace } from "./WorkspaceHub";

// A note, task or workspace that doesn't exist, and one the person can't see: always the same
// words, so a link never tells them which it is.
export default function NotFound() {
  const { language } = useI18n();
  const hub = useWorkspace();
  useEffect(() => {
    const before = document.title;
    document.title = `${tr("Page not found")} · NoteSpark`;
    return () => {
      document.title = before;
    };
  }, [language]);
  return (
    <div className="empty not-found" role="alert">
      <span className="empty-icon">
        <Icon name="search" size={28} />
      </span>
      <h1>{tr("Page not found")}</h1>
      <p>{tr("It may have been deleted, or this account may not have access to it.")}</p>
      <button type="button" className="button primary" onClick={() => hub.go({ page: "Dashboard", workspaceId: hub.space.serverId })}>
        {tr("Go to my dashboard")}
      </button>
    </div>
  );
}
