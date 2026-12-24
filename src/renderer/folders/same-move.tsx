/** After "Locate…": the other folders that the same change of path would find. */
import { useApp } from "../context.ts";
import { Button, Notice } from "../design/index.ts";
import type { SameMove } from "./actions.ts";

export function SameMoveNotice(props: { move: SameMove; onApply: () => void; onDismiss: () => void }) {
  const { move, onApply, onDismiss } = props;
  const { t } = useApp();
  const n = move.moves.length;
  return (
    <Notice
      actions={
        <>
          <Button compact onClick={onApply}>
            {t("folders.bulk_apply", { n })}
          </Button>
          <Button compact variant="ghost" onClick={onDismiss}>
            {t("common.dismiss")}
          </Button>
        </>
      }
    >
      {t("folders.bulk", { n, root: move.from })}
    </Notice>
  );
}
