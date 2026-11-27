import { createSignal, Show } from "solid-js";
import { Eraser, Trash2 } from "@/components/lucide-icons";
import { Button } from "@/components/ui/button";
import {
  createClearConversationDialog,
  createDeleteConversationDialog,
} from "@/components/dialogs/delete-conversation-dialog";
import { messageStores } from "@/libs/application/messaging/message-store";
import { appState } from "@/libs/state/app-state";
import { deleteConversationRecord } from "@/libs/state/delete-conversation-record";
import { t } from "@/i18n";

export function createConversationActions(
  isOnline: (id: string) => boolean,
) {
  const [busy, setBusy] = createSignal(false);
  const clearDialog = createClearConversationDialog();
  const deleteDialog = createDeleteConversationDialog();
  const run = async (
    id: string,
    action: "clear" | "delete",
  ) => {
    const conversation =
      appState.message.conversations.find(
        (item) => item.id === id,
      );
    if (
      !conversation ||
      busy() ||
      (action === "delete" && isOnline(id))
    )
      return false;
    setBusy(true);
    try {
      const confirmed = await (
        action === "clear" ? clearDialog : deleteDialog
      ).open(conversation.title, conversation.kind);
      // A peer may reconnect or the user may join while confirmation is open.
      if (
        !confirmed.result ||
        !appState.message.conversations.some(
          (item) => item.id === id,
        ) ||
        (action === "delete" && isOnline(id))
      )
        return false;
      if (action === "clear")
        messageStores.clearConversation(id);
      else deleteConversationRecord(id);
      return true;
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    clear: (id: string) => run(id, "clear"),
    remove: (id: string) => run(id, "delete"),
  };
}

export function ConversationActions(props: {
  conversationId: string;
  online: boolean;
  onDeleted?(): void;
}) {
  const actions = createConversationActions(
    (id) => id !== props.conversationId || props.online,
  );
  const conversation = () =>
    appState.message.conversations.find(
      (item) => item.id === props.conversationId,
    );
  const isRoom = () => conversation()?.kind === "room";
  return (
    <div class="space-y-3">
      <p class="text-muted-foreground text-xs leading-relaxed">
        {t(
          isRoom()
            ? "conversations.manage_room_hint"
            : "conversations.manage_hint",
        )}
      </p>
      <div class="flex flex-wrap gap-2">
        <Button
          wrap
          type="button"
          variant="outline"
          disabled={actions.busy() || !conversation()}
          onClick={() =>
            void actions.clear(props.conversationId)
          }
        >
          <Eraser class="size-4" />
          {t("conversations.clear")}
        </Button>
        <Button
          wrap
          type="button"
          variant="destructive"
          disabled={
            actions.busy() ||
            !conversation() ||
            props.online
          }
          onClick={async () => {
            const id = props.conversationId;
            if (
              (await actions.remove(id)) &&
              props.conversationId === id
            )
              props.onDeleted?.();
          }}
        >
          <Trash2 class="size-4" />
          {t(
            isRoom()
              ? "conversations.delete_room"
              : "conversations.delete",
          )}
        </Button>
      </div>
      <Show when={props.online}>
        <p class="text-muted-foreground text-xs">
          {t("conversations.delete_requires_exit")}
        </p>
      </Show>
    </div>
  );
}
