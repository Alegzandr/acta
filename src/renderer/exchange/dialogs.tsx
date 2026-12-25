/** The dialogs of components-app.md 5: Back up, Hand over topics, Export for the client, Import, Restore from snapshot, Reset. */

import { ExportForClient } from "../client-doc/dialog.tsx";
import { Backup } from "./backup.tsx";
import { HandOver } from "./handover.tsx";
import { Import } from "./import.tsx";
import { Reset } from "./reset.tsx";
import { Snapshots } from "./snapshots.tsx";
import { type Asked, exchangeDialog } from "./state.ts";

export default function ExchangeDialog({ asked }: { asked: Asked }) {
  const close = () => exchangeDialog.set(null);
  switch (asked.kind) {
    case "backup":
      return <Backup onClose={close} />;
    case "handover":
      return <HandOver record={asked.record} onClose={close} />;
    case "client":
      return <ExportForClient projectId={asked.projectId} onClose={close} />;
    case "import":
      return <Import name={asked.name} refused={asked.refused} onClose={close} />;
    case "snapshots":
      return <Snapshots onClose={close} />;
    case "reset":
      return <Reset onClose={close} onBackup={() => exchangeDialog.set({ kind: "backup" })} />;
  }
}
