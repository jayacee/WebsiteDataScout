/** Shared session context for all views of the main interface. */

import { createContext, useContext } from 'react';
import type { CapturedRequest, EndpointGroup } from '../types/endpoint';
import type { ScrapeJob } from '../types/scrape-job';
import type { Draft } from './draft';
import type { TabInfo } from './state';

/** Home, then the four steps: 1 find data, 2 choose fields, 3 set up & run, 4 results. */
export type Section = 'home' | 'source' | 'fields' | 'run' | 'results';

export interface ScoutContextValue {
  tab: TabInfo;
  inDevtools: boolean;
  capture: { active: boolean; source?: 'page' | 'devtools'; devtoolsOpen: boolean; error: string | null; setCapture: (v: boolean) => Promise<void> };
  requests: CapturedRequest[];
  groups: EndpointGroup[];
  requestById: Map<string, CapturedRequest>;
  clearRequests: () => Promise<void>;
  draft: Draft;
  updateDraft: (fn: (d: Draft) => Draft) => void;
  jobs: ScrapeJob[];
  go: (section: Section) => void;
}

export const ScoutContext = createContext<ScoutContextValue | null>(null);

export function useScout(): ScoutContextValue {
  const value = useContext(ScoutContext);
  if (!value) throw new Error('useScout must be used inside ScoutContext');
  return value;
}

/** The captured request currently selected for API extraction. */
export function useSelectedRequest(): CapturedRequest | undefined {
  const { draft, requestById } = useScout();
  return draft.api.requestId ? requestById.get(draft.api.requestId) : undefined;
}
