import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Client } from "discord.js";
import { CONFIG, MAGIC_GARDEN } from "../config";
import { startReminderControls } from "./reminderControls";
import type { ReminderList } from "./reminderList";
import { CONTROLS, ITEM_LIST, ROLE_PING_LIST, type ReminderListKind } from "./reminderMessages";

const MEMBER_USER_ID = "2000";
const OTHER_ROLE_ID = "3000";

async function clickAddItem(kind: ReminderListKind, userId: string, roleIds: readonly string[] | null): Promise<"form" | "refused"> {
  let clickButton: (interaction: unknown) => Promise<void> = async () => assert.fail("no listener registered");
  const client = {
    on: (_eventName: string, listener: typeof clickButton) => {
      clickButton = listener;
    },
  } as unknown as Client;
  const reminderList: ReminderList = {
    kind,
    load: async () => undefined,
    getSubscribers: () => new Map(),
    update: async () => new Map(),
    refreshStockTimes: async () => undefined,
  };
  const outcomes: ("form" | "refused")[] = [];
  startReminderControls(client, reminderList);
  await clickButton({
    customId: `${kind.idPrefix}${CONTROLS.ADD_ITEM}`,
    user: { id: userId },
    member: roleIds && { roles: { cache: new Map(roleIds.map((roleId) => [roleId, {}])) } },
    inCachedGuild: () => roleIds !== null,
    isMessageComponent: () => true,
    isModalSubmit: () => false,
    isButton: () => true,
    isUserSelectMenu: () => false,
    showModal: async () => outcomes.push("form"),
    reply: async () => outcomes.push("refused"),
  });
  const [outcome] = outcomes;
  assert.ok(outcome);
  return outcome;
}

describe("who can edit the lists", () => {
  for (const kind of [ITEM_LIST, ROLE_PING_LIST]) {
    it(`lets a member with the role edit ${kind.title}`, async () => {
      assert.equal(await clickAddItem(kind, MEMBER_USER_ID, [MAGIC_GARDEN.MAGIC_GARDEN_ROLE_ID]), "form");
    });

    it(`refuses a member without the role on ${kind.title}`, async () => {
      assert.equal(await clickAddItem(kind, MEMBER_USER_ID, [OTHER_ROLE_ID]), "refused");
    });
  }

  it("lets the developer edit without the role", async () => {
    assert.equal(await clickAddItem(ITEM_LIST, CONFIG.DEVELOPER_ID, []), "form");
  });

  it("refuses someone outside a server", async () => {
    assert.equal(await clickAddItem(ITEM_LIST, MEMBER_USER_ID, null), "refused");
  });
});
