import { createContext, useContext } from 'react';

/** `preview` is a smaller copy for lists, `save` lets the browser offer the file for saving. */
export type FileUrl = (fileId: string, use?: 'preview' | 'save') => string;
/** Where the bytes of a file come from. Reading is allowed per workspace, so the open workspace gives the address. */
export const FileUrlContext = createContext<FileUrl>(() => '');
export const useFileUrl = () => useContext(FileUrlContext);

export const fileSize = (bytes: number): string => (bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
