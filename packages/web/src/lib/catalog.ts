import {
  type CatalogPrinter,
  fetchCatalogPrinters,
  fetchGenerators,
  type GeneratorSummary,
} from "./api";
import { FETCH_MS, within } from "./belt";

export const CATALOG_MS = 60000;

export interface Catalog {
  printers: CatalogPrinter[];
  generators: GeneratorSummary[];
}

let cached: { at: number; catalog: Promise<Catalog> } | undefined;

export function loadCatalog(
  now = Date.now(),
  deadline = () => AbortSignal.timeout(FETCH_MS),
): Promise<Catalog> {
  if (cached && now >= cached.at && now - cached.at < CATALOG_MS) return cached.catalog;
  const signal = deadline();
  const reads = Promise.all([
    fetchCatalogPrinters(undefined, signal),
    fetchGenerators(undefined, signal),
  ]);
  const catalog = within(reads, signal).then(([printers, generators]) => ({
    printers,
    generators,
  }));
  cached = { at: now, catalog };
  catalog.catch(() => (cached = undefined));
  return catalog;
}
