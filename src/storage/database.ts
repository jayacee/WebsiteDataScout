/**
 * IndexedDB storage for larger data: captured requests (with response bodies) and
 * extracted records. Shared by every extension context (same origin).
 */

import type { CapturedRequest } from '../types/endpoint';
import type { StoredRecord } from '../types/record';

const DB_NAME = 'website-data-scout';
const DB_VERSION = 1;
const REQUESTS = 'requests';
const RECORDS = 'records';

let dbPromise: Promise<IDBDatabase> | null = null;

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export function openDatabase(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(REQUESTS)) {
          const store = db.createObjectStore(REQUESTS, { keyPath: 'id' });
          store.createIndex('tabId', 'tabId');
        }
        if (!db.objectStoreNames.contains(RECORDS)) {
          const store = db.createObjectStore(RECORDS, { keyPath: 'id', autoIncrement: true });
          store.createIndex('jobId', 'jobId');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
  }
  return dbPromise;
}

// ---- Captured requests ----

export async function putRequest(request: CapturedRequest): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(REQUESTS, 'readwrite');
  tx.objectStore(REQUESTS).put(request);
  await done(tx);
}

export async function getRequestsByTab(tabId: number): Promise<CapturedRequest[]> {
  const db = await openDatabase();
  const index = db.transaction(REQUESTS).objectStore(REQUESTS).index('tabId');
  return promisify(index.getAll(tabId) as IDBRequest<CapturedRequest[]>);
}

export async function getRequest(id: string): Promise<CapturedRequest | undefined> {
  const db = await openDatabase();
  return promisify(db.transaction(REQUESTS).objectStore(REQUESTS).get(id) as IDBRequest<CapturedRequest | undefined>);
}

export async function clearRequests(tabId?: number): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(REQUESTS, 'readwrite');
  const store = tx.objectStore(REQUESTS);
  if (tabId === undefined) store.clear();
  else {
    const keys = await promisify(store.index('tabId').getAllKeys(tabId));
    for (const key of keys) store.delete(key);
  }
  await done(tx);
}

// ---- Extracted records ----

export async function addRecords(records: StoredRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDatabase();
  const tx = db.transaction(RECORDS, 'readwrite');
  const store = tx.objectStore(RECORDS);
  for (const r of records) store.add(r);
  await done(tx);
}

export async function getRecords(jobId: string, limit?: number): Promise<StoredRecord[]> {
  const db = await openDatabase();
  const index = db.transaction(RECORDS).objectStore(RECORDS).index('jobId');
  const records = await promisify(index.getAll(jobId, limit) as IDBRequest<StoredRecord[]>);
  return records.sort((a, b) => a.seq - b.seq);
}

export async function countRecords(jobId: string): Promise<number> {
  const db = await openDatabase();
  return promisify(db.transaction(RECORDS).objectStore(RECORDS).index('jobId').count(jobId));
}

export async function getDedupeKeys(jobId: string): Promise<string[]> {
  return (await getRecords(jobId)).map((r) => r.dedupeKey);
}

export async function deleteRecords(jobId?: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(RECORDS, 'readwrite');
  const store = tx.objectStore(RECORDS);
  if (jobId === undefined) store.clear();
  else {
    const keys = await promisify(store.index('jobId').getAllKeys(jobId));
    for (const key of keys) store.delete(key);
  }
  await done(tx);
}
