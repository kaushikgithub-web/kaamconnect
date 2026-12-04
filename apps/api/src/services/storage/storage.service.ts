import { IStorageService } from "./storage.interface";
import { MemoryStorageAdapter } from "./memory-storage.adapter";
import { S3StorageAdapter } from "./s3-storage.adapter";
import { env } from "../../config/env";

export function createStorageService(): IStorageService {
  if (env.NODE_ENV === "test") {
    return new MemoryStorageAdapter();
  }

  switch (env.STORAGE_PROVIDER) {
    case "s3":
      return new S3StorageAdapter();
    case "memory":
    case "local":
    default:
      return new MemoryStorageAdapter();
  }
}

export const storageService = createStorageService();
