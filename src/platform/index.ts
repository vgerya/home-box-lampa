import type { Platform } from '../core/types';
import { androidPlatform } from './android';
import { isMac, macPlatform } from './mac';
import { tizenPlatform } from './tizen';
import { webPlatform } from './web';

export function createPlatform(): Platform {
  const w = window as any;
  if (w.tizen && w.webapis && w.webapis.avplay) return tizenPlatform();
  if (w.HBAndroid) return androidPlatform();
  if (isMac()) return macPlatform();
  return webPlatform();
}
