import type { GoogleSpreadsheet, GoogleSpreadsheetWorksheet } from 'google-spreadsheet';
import type { Message } from 'discord.js';
import * as util from './util';
import Cache from './cache';
import * as formula from './formula';

const CODE_BLOCK = '```';

function createTimerContext() {
  const entries: string[] = [];

  const timer = (name: string): (() => void) => {
    const start = Date.now();
    return () => {
      const durationSec = (Date.now() - start) / 1000;
      entries.push(`\`${name}\` took ${durationSec}s`);
    };
  };

  return { timer, entries };
}

function getSheet(doc: GoogleSpreadsheet, title: string): GoogleSpreadsheetWorksheet {
  const sheet = doc.sheetsByTitle[title];
  if (!sheet) throw new Error(`Sheet "${title}" not found`);
  return sheet;
}

async function loadMatchIdsAndCache(
  doc: GoogleSpreadsheet,
  cache: Cache,
  timer: (name: string) => () => void,
): Promise<number[]> {
  const [importTimer, cacheTimer] = (
    'Import Loader,Cache Loader'
      .split(',')
      .map((name) => timer(name))
  );

  const [mps] = await Promise.all([
    util
      .loadRowsUntilBlank(getSheet(doc, 'MP Links'), 8, 4)
      .then((mpLinkRows) => mpLinkRows.map((row) => row[0] as number))
      .finally(importTimer),
    cache.load().finally(cacheTimer),
  ]);

  return mps;
}

export async function update(doc: GoogleSpreadsheet, msg: Message): Promise<void> {
  const { channel } = msg;
  if (!channel.isSendable()) throw new Error('Cannot send messages in this channel');
  const status = await channel.send('Updating....');
  const { timer, entries: timed } = createTimerContext();

  await doc.loadInfo();

  const cacheSheet = getSheet(doc, 'Cache');
  const outputSheet = getSheet(doc, '_api');
  const cache = new Cache(cacheSheet);
  const mps = await loadMatchIdsAndCache(doc, cache, timer);

  const processTimer = timer('Processing');
  await formula
    .StatsData(mps, outputSheet, (id) => cache.fetch(id))
    .finally(processTimer);

  const saveTimer = timer('Saving');
  await Promise.all([
    cache.save(),
    cacheSheet.saveUpdatedCells(),
    outputSheet.saveUpdatedCells(),
  ]).finally(saveTimer);

  await status.edit(
    `Stats Sheet has been updated\t${CODE_BLOCK}js\n${timed.join('\n')}\n${CODE_BLOCK}`,
  );
}
