import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
/** Mỗi tệp test dùng thư mục dữ liệu và cấu hình riêng, không chạm dữ liệu thật. */
export const TMP = mkdtempSync(path.join(tmpdir(), 'radar-test-'));
process.env.RADAR_DATA = TMP; process.env.RADAR_CONFIG = path.join(TMP, 'cau-hinh.jsonc'); process.env.RADAR_ENV = path.join(TMP, '.env');
for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'SOLANA_RPC_URL', 'SOLANA_WS_URL']) delete process.env[k];
