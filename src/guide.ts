import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statfsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DB, Row } from './db.ts';
import { DEFAULTS, NOTES, type Config } from './config.ts';
import { DATA, DAY, ROOT } from './util.ts';
import { cacBan } from './backup.ts';
import { boCauHinh, thuMucStartup } from './setup.ts';

/**
 * Nguồn duy nhất của trang Quản trị. Thêm cột, cài đặt, trang, lệnh, nguồn, nhóm tin hay loại sự kiện mà không ghi ở đây
 * thì `npm test` báo lỗi, và trang Quản trị liệt kê mục còn thiếu.
 */
export type ThongSo = { nhom: string; cot: string[]; ten: string; nghia: string; dung: string; nguon: string; xem: string; tu: string };
export const BAN = '1.27.0';
const V1 = '1.0.0', B110 = '1.10.0', B111 = '1.11.0', B112 = '1.12.0', B113 = '1.13.0', B114 = '1.14.0', B115 = '1.15.0', B116 = '1.16.0', B117 = '1.17.0', B118 = '1.18.0', B119 = '1.19.0', B120 = '1.20.0', B121 = '1.21.0', B122 = '1.22.0', B123 = '1.23.0', B124 = '1.24.0', B125 = '1.25.0', B126 = '1.26.0', B127 = '1.27.0', B19 = '1.9.0', B18 = '1.8.0', B17 = '1.7.0', B16 = '1.6.0', B15 = '1.5.0', B14 = '1.4.0', B13 = '1.3.0', B12 = '1.2.0', B11 = '1.1.0';
const n = (nhom: string, rows: [cot: string, ten: string, nghia: string, dung: string, nguon: string, xem: string, tu?: string][]): ThongSo[] =>
  rows.map(([cot, ten, nghia, dung, nguon, xem, tu = V1]) => ({ nhom, cot: cot.split(' '), ten, nghia, dung, nguon, xem, tu }));

const MR = 'Meme Rush', DX = 'DEX Screener', TINH = 'Ứng dụng tính', RPC = 'RPC Solana', TK = 'Trang token', TD = 'Theo dõi', CB = 'Cảnh báo';
export const THONG_SO: ThongSo[] = [
  ...n('Nhận diện token', [
    ['tokens.symbol tokens.name', 'Ticker và tên', 'Tên do người tạo token tự đặt.', 'Tìm nhanh. Nhiều token trùng ticker, nên luôn đối chiếu địa chỉ.', `${RPC}, ${MR}, ${DX}`, TD],
    ['tokens.address tokens.addr_key', 'Địa chỉ token', 'Mã duy nhất của token trên mạng. addr_key là bản chuẩn hóa để so khớp.', 'Cách duy nhất chắc chắn để biết đúng token. Chép để tra trên explorer.', 'Mọi nguồn', TD],
    ['tokens.chain pools.chain chain_events.chain topics.chain', 'Mạng', 'Solana, BSC hoặc Base.', 'Lọc theo mạng. Chỉ Solana có bằng chứng giao dịch trên chuỗi.', 'Mọi nguồn', TD],
    ['tokens.launchpad', 'Launchpad', 'Nơi phát hành token: Pump.fun, Four.meme, Flap, Clanker.', 'So tỷ lệ đạt mốc giữa các nơi phát hành.', `${RPC}, ${MR}`, TD],
    ['tokens.stage tokens.stage_seen_at', 'Giai đoạn', 'Mới tạo, Sắp chuyển hoặc Đã chuyển lên sàn DEX; kèm lúc thấy giai đoạn đó.', 'Token đã chuyển có pool DEX thật; token chưa chuyển còn nằm trên bonding curve.', `${RPC}, ${MR}`, TD],
    ['tokens.progress', 'Tiến độ bonding curve', 'Phần trăm bonding curve đã bán. Đạt 100% thì token chuyển lên DEX.', 'Biết token còn cách lúc chuyển sàn bao xa.', MR, 'Dữ liệu lưu'],
    ['tokens.created_at tokens.created_ref', 'Thời điểm tạo và bằng chứng', 'Lúc token được tạo, kèm chữ ký giao dịch (tx:) hoặc tên nguồn báo (nguồn:).', 'Tính tuổi token. Bằng chứng tx: mạnh hơn nguồn:.', `${RPC}, ${MR}`, TK],
    ['tokens.first_seen_at', 'Lần đầu ứng dụng thấy', 'Lúc ứng dụng nhận được token này lần đầu.', 'So với thời điểm tạo để biết ứng dụng phát hiện nhanh hay chậm.', TINH, TD],
    ['tokens.first_swap_at tokens.first_swap_ref', 'Swap sớm nhất có bằng chứng', 'Giao dịch mua bán sớm nhất mà ứng dụng đã đọc được, kèm chữ ký.', 'Xem giá từ đầu. Đây có thể chưa phải giao dịch đầu tiên thật nếu chưa backfill tới đầu.', RPC, TK],
    ['tokens.migrated_at tokens.migrated_ref', 'Thời điểm chuyển DEX', 'Lúc token rời bonding curve sang pool DEX, kèm bằng chứng.', 'Đánh dấu trên đồ thị; nhiều token đổi hành vi giá sau thời điểm này.', `${RPC}, ${MR}`, TK],
    ['tokens.creator', 'Ví tạo (ví dev)', 'Ví đã tạo token.', 'Xem các token khác của cùng ví và theo dõi ví này bán hay chuyển.', `${RPC}, ${MR}`, TK],
    ['tokens.decimals', 'Số chữ số thập phân', 'Cách quy đổi số lượng thô trên chuỗi.', 'Tính đúng giá từ giao dịch.', `${RPC}, ${MR}`, 'Dữ liệu lưu'],
    ['tokens.extra', 'Thông tin thêm', 'Gồm: supply (tổng cung), quote (tài sản ghép cặp), mayhem (chế độ Mayhem của Pump), protocol (mã launchpad), dev_migrate (số token ví dev từng chuyển DEX), social (web, X, Telegram).', 'Tính FDV và tra thêm về dự án. Liên kết do người tạo khai, chưa được kiểm chứng.', `${RPC}, ${MR}`, 'Dữ liệu lưu'],
    ['tokens.reverted observations.reverted pools.reverted', 'Đã bị đảo', 'Giao dịch gốc bị mạng loại bỏ sau khi đã thấy.', 'Dòng bị đảo không còn được dùng để tính toán.', RPC, TK],
  ]),
  ...n('Giá và quy mô', [
    ['observations.price_usd', 'Giá', 'Giá USD của một token tại lúc lấy mẫu.', 'Gốc để tính x giá và sụt giảm.', `${DX}, ${MR}, ${RPC}`, TD],
    ['observations.mcap_usd observations.mcap_def', 'Vốn hóa và định nghĩa', 'Giá nhân lượng lưu hành theo cách tính của nguồn; mcap_def ghi rõ nguồn nào.', 'So quy mô token và tính x vốn hóa. Chỉ so hai số cùng định nghĩa.', `${DX}, ${MR}`, TD],
    ['observations.fdv_usd', 'FDV', 'Giá nhân tổng cung, tính cả phần chưa lưu hành.', 'Tham khảo khi thiếu vốn hóa. Không dùng để kích hoạt mốc x vốn hóa.', `${DX}, ${RPC}`, TD],
    ['observations.liq_usd observations.liq_ok_usd', 'Thanh khoản', 'Giá trị tài sản nằm trong pool. liq_ok_usd là phần đủ tin cậy để dùng khi xét điều kiện.', 'Pool càng mỏng, giá càng dễ bị đẩy và càng khó khớp lệnh ở giá đang hiện.', `${DX}, ${MR}, ${RPC}`, TD],
    ['observations.volume_usd observations.volume_window', 'Volume và khung', 'Tổng giá trị giao dịch trong khung thời gian ghi kèm (ví dụ h24).', 'Đo mức sôi động. Không so hai volume khác khung.', `${DX}, ${MR}`, TK],
    ['observations.fx_rate observations.fx_pair', 'Tỷ giá quy đổi', 'Giá USD của tài sản ghép cặp (như SOL) lúc lấy mẫu.', 'Kiểm lại cách quy đổi giá.', `${DX}, ${RPC}`, 'CSV Quan sát'],
    ['observations.missing', 'Lý do thiếu', 'Ghi trường nào nguồn không trả và vì sao.', 'Phân biệt "bằng 0" với "không có dữ liệu".', 'Mọi nguồn', 'CSV Quan sát'],
  ]),
  ...n('Người mua và dòng tiền', [
    ['observations.txns observations.buys observations.sells', 'Số lệnh, lệnh mua, lệnh bán', 'Đếm giao dịch trong khung của nguồn.', 'Xem bên mua hay bên bán nhiều hơn. Một ví có thể đặt nhiều lệnh, nên đây không phải số người.', `${DX}, ${MR}`, TD],
    ['observations.buyers', 'Số người mua', 'Số ví mua khác nhau.', 'Để sẵn cho nguồn tương lai. Hiện chưa nguồn nào trả, nên luôn thiếu.', 'Chưa có', TD],
    ['observations.net_buy_usd', 'Mua ròng', 'Giá trị mua trừ giá trị bán.', 'Số dương nghĩa là tiền vào nhiều hơn tiền ra trong khung của nguồn.', MR, TD],
    ['observations.holders calls.holders', 'Holder', 'Số ví đang giữ token.', 'Ít holder thường đi cùng mức tập trung cao.', MR, TD],
    ['observations.top10_pct', 'Top 10 nắm giữ', 'Tỷ lệ nguồn cung do 10 ví lớn nhất giữ.', 'Tỷ lệ cao nghĩa là vài ví có thể làm giá đổi mạnh.', MR, TK],
    ['observations.dev_pct observations.dev_state', 'Ví dev nắm giữ và trạng thái', 'Tỷ lệ ví dev còn giữ, kèm nhận xét của nguồn về việc dev đã giảm bao nhiêu.', 'Theo dõi rủi ro dev xả. Đây là số nguồn báo, chưa phải bằng chứng giao dịch.', MR, 'Nghiên cứu'],
  ]),
  ...n('Pool và sàn', [
    ['pools.address pools.addr_key pools.dex', 'Pool và sàn', 'Địa chỉ pool và sàn chứa pool (PumpSwap, Raydium, PancakeSwap...).', 'Mở đúng cặp giao dịch để đối chiếu.', `${DX}, ${RPC}`, TK],
    ['pools.kind', 'Loại pool', 'bonding (chưa lên DEX), amm hoặc clmm (thanh khoản tập trung).', 'Pool bonding hết hiệu lực sau khi token chuyển DEX.', `${DX}, ${RPC}`, TK],
    ['pools.quote pools.token_side', 'Tài sản ghép cặp và phía của token', 'Token được ghép với SOL, USDC... và nằm ở phía base hay quote.', 'Tránh đọc ngược giá.', RPC, TK],
    ['pools.verified pools.evidence pools.source', 'Đã xác minh, bằng chứng, nguồn', 'Pool có giao dịch hoặc tài khoản trên chuỗi chứng minh hay chưa.', 'Pool chưa xác minh có nhãn Chờ xác minh pool.', RPC, TK],
    ['pools.created_at pools.first_seen_at', 'Tuổi pool', 'Lúc pool được tạo và lúc ứng dụng thấy.', 'Biết pool mới hay cũ.', `${DX}, ${RPC}`, TK],
    ['pools.last_liq pools.last_price pools.last_at', 'Số liệu pool gần nhất', 'Thanh khoản, giá và thời điểm mới nhất của riêng pool.', 'Chọn pool tham chiếu.', DX, TK],
    ['tokens.ref_pool_id', 'Pool tham chiếu', 'Pool đang được dùng để lấy giá chính thức cho token.', 'Mọi hệ số x chỉ dùng giá của pool này.', TINH, TK],
    ['pool_ref_log.from_pool pool_ref_log.to_pool pool_ref_log.at pool_ref_log.reason', 'Lịch sử đổi pool', 'Đổi từ pool nào sang pool nào, khi nào, vì sao.', 'Giải thích khi đồ thị đổi mức giá sau lúc chuyển DEX.', TINH, TK],
  ]),
  ...n('Cảnh báo gốc (call)', [
    ['calls.called_at calls.decided_at', 'Thời điểm call và lúc quyết định', 'Thời điểm số liệu gốc và lúc ứng dụng tạo call.', 'Mọi hệ số x tính từ thời điểm này. Giá trị gốc bị khóa, không sửa được.', TINH, CB],
    ['calls.price_usd calls.mcap_usd calls.mcap_def calls.fdv_usd calls.liq_usd calls.volume_usd calls.volume_window', 'Số liệu gốc lúc call', 'Giá, vốn hóa, FDV, thanh khoản, volume đúng lúc call.', 'Mẫu số của x giá và x vốn hóa.', `${DX}, ${MR}`, TK],
    ['calls.reasons', 'Lý do cảnh báo', 'Từng tiêu chí với giá trị, ngưỡng và nguồn.', 'Hiểu vì sao token được báo, và ngưỡng nào vừa đủ qua.', TINH, TK],
    ['calls.quality', 'Chất lượng gốc', 'Cho biết thanh khoản có đi cùng mẫu giá, hay lấy từ mẫu gần nhất.', 'Ưu tiên call ghi "đủ dữ liệu" khi nghiên cứu.', TINH, TK],
    ['calls.age_ms calls.age_basis', 'Tuổi lúc call', 'Tuổi token khi báo, tính từ lúc tạo hoặc từ lúc thấy lần đầu.', 'So token báo sớm với token báo muộn.', TINH, TK],
    ['calls.strategy calls.strategy_id strategies.name strategies.version strategies.config', 'Chiến lược và phiên bản', 'Bộ ngưỡng đã tạo ra call. Đổi ngưỡng tạo phiên bản mới.', 'So kết quả trước và sau khi chỉnh ngưỡng.', TINH, TK],
    ['calls.episode', 'Đợt', 'Lần báo thứ mấy của cùng token.', 'Tách các đợt theo dõi, không trộn kết quả.', TINH, TK],
    ['calls.kind', 'Loại call', 'live (thật), demo (mẫu) hoặc simulated (mô phỏng tại T).', 'Thống kê thật không lẫn call mô phỏng.', TINH, TK],
    ['calls.features', 'Đặc điểm lúc call', 'Ảnh chụp thông tin đã có lúc báo: mạng, launchpad, giai đoạn, tuổi, thanh khoản, volume, holder, top 10, mua ròng, ví dev.', 'Trang Nghiên cứu so nhóm đạt và không đạt bằng đúng các số này.', TINH, 'Nghiên cứu'],
    ['calls.expires_at calls.closed_at calls.invalid_reason', 'Hạn, lúc đóng, lý do vô hiệu', 'Call theo dõi tới khi hết hạn. Call vô hiệu khi dữ liệu gốc bị đảo.', 'Biết call còn chạy hay đã kết thúc.', TINH, TK],
    ['calls.tg_sent_at calls.tg_message_id calls.tg_chat', 'Gửi Telegram', 'Lúc gửi và mã tin.', 'Đo độ trễ từ lúc quyết định tới lúc bạn nhận tin.', 'Telegram', TK],
  ]),
  ...n('Kết quả sau call', [
    ['call_state.x_price call_state.x_mcap', 'x giá và x vốn hóa hiện tại', 'Số hiện tại chia số lúc call. x2 là gấp đôi, x0,5 là còn một nửa.', 'Xem nhanh call đang lên hay xuống. Hai hệ số lệch nhau khi lượng lưu hành đổi.', TINH, TD],
    ['call_state.peak_price call_state.peak_x_price call_state.peak_price_at call_state.peak_mcap call_state.peak_x_mcap call_state.peak_mcap_at', 'Đỉnh sau call', 'Mức cao nhất đã quan sát và thời điểm.', 'Đánh giá call. Đỉnh ngắn giữa hai mẫu có thể bị sót.', TINH, TK],
    ['call_state.low_price call_state.low_x_price call_state.low_price_at', 'Đáy sau call', 'Mức thấp nhất đã quan sát và thời điểm.', 'Biết đã giảm sâu tới đâu, kể cả khi sau đó tăng.', TINH, TK],
    ['call_state.dd_call_pct call_state.dd_peak_pct call_state.dd_mcap_call_pct call_state.dd_mcap_peak_pct', 'Sụt giảm so với call và so với đỉnh', 'Phần trăm thay đổi so với lúc call và so với đỉnh, theo giá và vốn hóa.', 'Token đạt x50 rồi mất 99% từ đỉnh vẫn hiện rõ ở đây.', TINH, TK],
    ['call_state.price_usd call_state.mcap_usd call_state.liq_usd call_state.last_at call_state.samples', 'Mẫu gần nhất và số mẫu', 'Số liệu mới nhất đã dùng và tổng số mẫu.', 'Biết hệ số x dựa trên dữ liệu mới hay cũ.', TINH, TK],
    ['call_state.last_quality call_state.last_reason call_state.low_liq_streak', 'Cổng chất lượng', 'Mẫu gần nhất đạt hay không và lý do; số mẫu thanh khoản thấp liên tiếp.', 'Khi không đạt, mốc mới nằm ở Chờ xác minh.', TINH, TK],
    ['milestones.metric milestones.threshold milestones.x_value milestones.seen_at', 'Mốc x', 'Lần đầu quan sát x giá hoặc x vốn hóa vượt x2, x5, x10... tới x500.', 'Trả lời token nào đạt mốc và mất bao lâu.', TINH, TK],
    ['milestones.status milestones.reason milestones.confirmed_at', 'Trạng thái mốc', 'Đã xác nhận, Chờ xác minh hoặc Đã thu hồi, kèm lý do.', 'Chỉ mốc đã xác nhận được tính vào thống kê.', TINH, TK],
    ['milestones.after_at milestones.gap', 'Gián đoạn quanh mốc', 'Mẫu ngay trước mốc và cờ báo có khoảng trống dài.', 'Khi có gián đoạn, thời gian tới mốc là một khoảng, không phải một điểm.', TINH, TK],
    ['call_windows.win call_windows.ends_at call_windows.end_x_price call_windows.last_at', 'Cửa sổ 24 giờ, 7 ngày, 30 ngày', 'Kết quả riêng của từng khoảng thời gian sau call.', 'Mốc đạt ở ngày thứ ba tính cho cửa sổ 7 ngày, không tính cho 24 giờ.', TINH, TK],
    ['call_windows.covered_ms call_windows.samples call_windows.max_gap_ms', 'Độ phủ mẫu', 'Phần thời gian trong cửa sổ có dữ liệu, số mẫu và khoảng trống dài nhất.', 'Độ phủ thấp thì kết quả ghi Thiếu dữ liệu, không ghi Không đạt.', TINH, TK],
    ['call_windows.peak_x_price call_windows.peak_x_mcap call_windows.low_x_price call_windows.low_x_mcap', 'Đỉnh và đáy trong cửa sổ', 'Hệ số cao nhất và thấp nhất trong từng cửa sổ.', 'So các call trong cùng một khoảng thời gian.', TINH, TK],
    ['call_flags.kind call_flags.level call_flags.status call_flags.at call_flags.detail', 'Cờ rủi ro', 'Loại cờ, mức, trạng thái, thời điểm và chi tiết. Ý nghĩa từng cờ ở tab Nhãn.', 'Danh sách Cảnh báo cần kiểm tra ở trang Theo dõi lấy từ đây.', TINH, TD],
  ]),
  ...n('Sự kiện trên chuỗi (Solana)', [
    ['chain_events.type', 'Loại sự kiện', 'Tạo token, mua, bán, chuyển DEX, nhận phí... Ý nghĩa từng loại ở tab Nhãn.', 'Dựng lại những gì đã xảy ra với token.', RPC, TK],
    ['chain_events.tx chain_events.pos chain_events.slot', 'Chữ ký, vị trí, slot', 'Định danh chính xác sự kiện trong giao dịch.', 'Mở trên Solscan để tự kiểm chứng.', RPC, TK],
    ['chain_events.wallet chain_events.usd', 'Ví và giá trị', 'Ví thực hiện và giá trị quy đổi USD.', 'Nhận ra ví dev và giao dịch lớn.', RPC, TK],
    ['chain_events.commitment chain_events.reverted_at', 'Mức xác nhận', 'Đã xác nhận, Đã chốt hoặc Bị đảo.', 'Đã chốt là không thể đảo ngược.', RPC, TK],
    ['chain_events.event_at chain_events.received_at chain_events.source', 'Giờ trên chuỗi, giờ nhận, nguồn', 'Lúc sự kiện xảy ra và lúc ứng dụng nhận được.', 'Đo độ trễ thu thập.', RPC, TK],
    ['chain_events.data', 'Chi tiết thô', 'Số lượng token và tài sản ghép, giá tính ra, chương trình phát sự kiện.', 'Tra cứu sâu khi cần kiểm lại phép tính.', RPC, 'Dữ liệu lưu'],
  ]),
  ...n('Chủ đề', [
    ['topics.name topics.type topics.summary topics.link', 'Chủ đề, loại, tóm tắt, liên kết', 'Câu chuyện đang được nhắc tới, do Binance tổng hợp.', 'Biết token đi theo chủ đề gì. Nội dung là của nguồn, chưa được kiểm chứng.', 'Topic Rush', 'Chủ đề'],
    ['topics.inflow topics.inflow_1h topics.inflow_ath', 'Dòng tiền ròng', 'Tổng, trong 1 giờ và mức cao nhất của chủ đề.', 'Xem chủ đề nóng lên hay nguội đi.', 'Topic Rush', 'Chủ đề'],
    ['topics.tokens topics.token_count', 'Token liên quan', 'Danh sách token của chủ đề với dòng tiền, vốn hóa, thanh khoản, holder.', 'Đi từ chủ đề tới token.', 'Topic Rush', 'Chủ đề'],
    ['topics.list topics.snap_at topics.created_at', 'Danh sách và lúc chụp', 'Danh sách nào của nguồn và thời điểm ứng dụng lưu.', 'So các lần chụp theo thời gian.', 'Topic Rush', 'Chủ đề'],
  ]),
  ...n('Nến và xếp hạng', [
    ['candles.t candles.o candles.h candles.l candles.c', 'Nến ngày', 'Giá mở, cao, thấp, đóng của mỗi ngày UTC.', 'Đầu vào của bảng xếp hạng. Cần 8 ngày liên tiếp mới chấm điểm.', 'GeckoTerminal hoặc CSV', TK],
    ['candles.v candles.v_unit candles.tf candles.source candles.imported_at', 'Volume nến, đơn vị, nguồn', 'Volume ngày kèm đơn vị, khung nến và nơi lấy.', 'Tính hệ số R. Không trộn nến khác đơn vị.', 'GeckoTerminal hoặc CSV', TK],
    ['scores.momentum', 'Điểm động lượng', '0 đến 100. Cao khi giá 7 ngày tăng, volume tăng và giá còn gần đỉnh.', 'Tìm token đang có đà. Điểm mô tả quá khứ, không dự báo.', TINH, 'Xếp hạng'],
    ['scores.sideways', 'Điểm đi ngang', '0 đến 100. Cao khi biên độ 7 ngày hẹp và giá gần đỉnh.', 'Tìm token đang tích lũy trong biên độ hẹp.', TINH, 'Xếp hạng'],
    ['scores.volatility', 'Điểm biến động', '0 đến 100. Cao khi giá trong ngày đổi mạnh và volume tăng.', 'Tìm token đang biến động lớn, cả tăng lẫn giảm.', TINH, 'Xếp hạng'],
    ['scores.components', 'Thành phần điểm', 'tang_7n, giao_dich, dai_hep, gan_dinh, bien_dong; loi_suat_7n (lợi suất 7 ngày), R (volume so với trung vị 7 ngày trước), dai_gia_7n (biên độ), doi_1n (đổi 1 ngày).', 'Hiểu vì sao điểm cao hay thấp.', TINH, 'Xếp hạng'],
    ['scores.price_state scores.reason scores.day', 'Trạng thái giá, lý do, ngày', 'Nhãn như Tăng có volume, Đi ngang, Tăng sốc; hoặc lý do chưa đủ điểm.', 'Đọc nhanh tình trạng giá của ngày đã đóng.', TINH, 'Xếp hạng'],
    ['scores.config_hash scores.computed_at', 'Phiên bản trọng số', 'Mã của bộ trọng số đã dùng và lúc tính.', 'Chỉ so điểm cùng phiên bản.', TINH, 'Xếp hạng'],
  ]),
  ...n('Nguồn và vận hành', [
    ['source_status.state source_status.last_try_at source_status.last_ok_at source_status.last_count', 'Trạng thái nguồn', 'Nguồn hoạt động, lỗi, chờ hạn mức hay tắt; lần thử, lần thành công và số bản ghi.', 'Việc đầu tiên cần xem khi thấy dữ liệu đứng yên.', TINH, 'Nguồn'],
    ['source_status.last_error source_status.failures source_status.retry_at source_status.lag_ms source_status.note', 'Lỗi, thử lại, độ trễ', 'Lỗi gần nhất, số lần lỗi liên tiếp, lúc thử lại và độ trễ.', 'Lỗi lẻ tự hết là bình thường. Lỗi liên tiếp nhiều lần mới cần xử lý.', TINH, 'Nguồn'],
    ['source_gaps.from_at source_gaps.to_at source_gaps.reason source_gaps.filled', 'Khoảng dữ liệu thiếu', 'Khoảng thời gian không lấy được dữ liệu và đã bù hay chưa.', 'Đọc cùng độ phủ trước khi kết luận về một call.', TINH, 'Nguồn'],
    ['sightings.source sightings.source_ref sightings.stage sightings.event_at sightings.received_at sightings.last_at', 'Nguồn đã thấy token', 'Nguồn nào thấy token, ở giai đoạn nào, lần đầu và lần cuối.', 'Token được nhiều nguồn thấy thì dễ đối chiếu hơn.', TINH, TK],
    ['smoke.adapter smoke.ok smoke.at smoke.endpoint smoke.entity smoke.url smoke.fields smoke.detail', 'Kết quả thử nguồn', 'Lần thử trực tiếp gần nhất của từng nguồn, kèm địa chỉ và ví dụ thật.', 'Bằng chứng nguồn còn hoạt động.', TINH, 'Nguồn'],
    ['outbox.grp outbox.status outbox.body outbox.attempts outbox.next_at outbox.sent_at outbox.message_id outbox.last_error outbox.created_at', 'Hàng đợi Telegram', 'Từng tin, nhóm, trạng thái gửi, số lần thử và lỗi.', 'Tìm tin chưa gửi được hoặc không rõ đã tới chưa.', TINH, 'Nguồn'],
    ['watchlist.added_at watchlist.note', 'Danh sách theo dõi', 'Token bạn tự đánh dấu và lúc thêm.', 'Token trong danh sách được giữ dữ liệu, không bị dọn.', 'Bạn', TD],
  ]),
  ...n('Quỹ ảo và bộ lọc', [
    ['tim_token.tim_at tim_token.gia tim_token.von_hoa tim_token.thanh_khoan tim_token.volume tim_token.holder tim_token.top10 tim_token.dev_pct tim_token.mua_rong tim_token.ty_le_mua tim_token.tuoi_phut tim_token.giai_doan tim_token.bac', 'Lúc tìm thấy và số liệu khi đó', 'Ảnh chụp token đúng lúc được tìm: giá, vốn hóa, thanh khoản, volume, holder, tỷ lệ nắm giữ, mua ròng, lệnh mua trên lệnh bán, tuổi. bac là bậc thanh khoản 5K, 8K, 12K, 20K, 40K; token được xét lại khi lên bậc mới.', 'Biết quyết định dựa trên số nào. Không bị sửa về sau.', `${MR}, ${DX}`, 'Quỹ ảo', B13],
    ['tim_token.dat tim_token.ly_do tim_token.bo_loc_id tim_token.quyet_dinh', 'Lý do chọn hoặc loại', 'Từng điều kiện, giá trị thật, ngưỡng và đạt hay không; bộ lọc nào đang dùng; đã mua hay vì sao không mua.', 'Token bị loại cũng được theo dõi, để thấy bộ lọc đã bỏ lỡ token nào.', TINH, 'Quỹ ảo', B13],
    ['tim_token.muc_tieu_x tim_token.x2_at tim_token.x5_at tim_token.x10_at', 'Mục tiêu và thời gian đạt', 'Số lần tăng cần đạt và lúc giá đạt x2, x5, x10 so với giá lúc tìm.', 'Đếm token đạt mục tiêu và xem mất bao lâu.', TINH, 'Quỹ ảo', B13],
    ['tim_token.x_nay tim_token.dinh_x tim_token.dinh_at tim_token.day_x tim_token.mau tim_token.cuoi_at tim_token.dong_at tim_token.ket_qua', 'Diễn biến và kết quả cuối', 'Hiện tại, đỉnh, đáy so với lúc tìm; số lần đo; kết quả khi hết 7 ngày theo dõi hoặc khi token mất thanh khoản.', 'Đỉnh cao chưa chắc bán được ở đó. Xem cùng lệnh ảo.', TINH, 'Quỹ ảo', B13],
    ['quy_vi_the.mua_at quy_vi_the.gia_mua quy_vi_the.von quy_vi_the.so_luong quy_vi_the.con_lai quy_vi_the.buoc', 'Lệnh mua ảo', 'Lúc mua, giá khớp sau phí và trượt giá, số tiền, số token và phần còn giữ. buoc là số lần đã chốt lời.', 'Giá mua thường cao hơn giá lúc tìm vài phần trăm do trượt giá.', TINH, 'Quỹ ảo', B13],
    ['quy_vi_the.muc_tieu_x quy_vi_the.dat_at quy_vi_the.dinh_x quy_vi_the.dinh_at', 'Mục tiêu của lệnh', 'Mục tiêu, lúc đạt và đỉnh, tính từ giá mua đã khớp.', 'Khác với x của lượt tìm vì tính từ giá mua, không phải giá hiển thị.', TINH, 'Quỹ ảo', B13],
    ['quy_vi_the.thu_ve quy_vi_the.dong_at quy_vi_the.lai quy_vi_the.ly_do_ban', 'Kết quả của lệnh', 'Tổng tiền thu về, lúc bán hết, lãi hoặc lỗ và lý do bán cuối cùng.', 'Đây là kết quả đã trừ phí và trượt giá.', TINH, 'Quỹ ảo', B13],
    ['quy_khop.at quy_khop.loai quy_khop.gia_tt quy_khop.gia_khop quy_khop.so_luong quy_khop.usd quy_khop.phi quy_khop.ly_do', 'Sổ lệnh', 'Từng lần mua và bán ảo: giá thị trường, giá khớp, số lượng, tiền, phí, lý do.', 'Sổ không sửa, không xóa được.', TINH, 'Quỹ ảo', B13],
    ['quy_dot.bat_dau quy_dot.ket_thuc quy_dot.von quy_dot.tien_mat quy_dot.gia_tri quy_dot.dong_at quy_gia_tri.at quy_gia_tri.gia_tri quy_gia_tri.tien_mat quy_gia_tri.vi_the', 'Quỹ và giá trị quỹ', 'Quỹ chạy liên tục; ket_thuc là lúc hết chu kỳ đo hiện tại. Giá trị là tiền mặt cộng số thu được nếu bán hết ngay.', 'So với mục tiêu của chu kỳ. Giá trị đã trừ phí bán.', TINH, 'Quỹ ảo', B13],
    ['bo_loc.tu_at bo_loc.den_at bo_loc.tham_so bo_loc.tu_id bo_loc.ly_do', 'Phiên bản bộ lọc', 'Bộ ngưỡng, thời gian dùng, bộ trước đó và lý do thay.', 'So kết quả giữa các phiên bản.', TINH, 'Quỹ ảo', B13],
    ['toi_uu.ngay toi_uu.at toi_uu.so_mau toi_uu.so_x5 toi_uu.cu_id toi_uu.moi_id toi_uu.ket_luan toi_uu.chi_tiet', 'Nhật ký tối ưu', 'Mỗi ngày: số lượt tìm đã dùng, số token x5, bộ cũ, bộ mới nếu có, kết luận và số liệu so sánh.', 'Xem vì sao bộ lọc được đổi hoặc giữ.', TINH, 'Quỹ ảo', B13],
    ['tim_gia.at tim_gia.gia tim_gia.thanh_khoan gia_theo_doi.tu_at gia_theo_doi.den_at gia_theo_doi.cuoi_at gia_theo_doi.gia gia_theo_doi.thanh_khoan gia_theo_doi.cho_gia gia_theo_doi.thieu gia_theo_doi.luu_at gia_theo_doi.luu_gia', 'Đường giá để thử lại', 'Giá và thanh khoản sau lúc tìm. Giá nhảy trên 4 lần hoặc rơi trên 80% phải có mẫu thứ hai xác nhận (cho_gia).', 'Dữ liệu để thử bộ lọc khác trên cùng quá khứ. Giữ 22 ngày.', DX, 'Dữ liệu lưu', B13],
    ['tim_token.rui_ro', 'Thẩm định hợp đồng', 'Dấu hiệu bị chặn và điều cần lưu ý: không bán được, đóng băng ví, in thêm token, thuế cao.', 'Có dấu hiệu bị chặn thì quỹ không mua. Trống nghĩa là nguồn chưa có dữ liệu.', 'GoPlus', 'Quỹ ảo', B14],
    ['tim_token.ai_y_kien tim_token.ai_diem tim_token.ai_ly_do', 'Ý kiến AI', 'AI khuyên mua hay bỏ, điểm 0 đến 100 và lý do, ghi trước khi biết kết quả.', 'So hai nhóm sau 24 giờ ở tab Tác tử. AI chưa quyết định lệnh.', 'Dịch vụ AI', 'Quỹ ảo', B14],
    ['tac_tu.ma tac_tu.at tac_tu.viec tac_tu.muc tac_tu.token_vao tac_tu.token_ra tac_tu.chi_phi', 'Nhật ký tác tử', 'Tác tử nào làm gì, lúc nào, dùng bao nhiêu token AI và tốn bao nhiêu USD.', 'Kiểm lại từng quyết định và chi phí.', TINH, 'Quỹ ảo', B14],
    ['quy_vi_the.ngan quy_vi_the.luat tim_token.ngan', 'Ngăn vốn của lệnh', 'Lệnh thuộc ngăn ngày, tuần hay tháng, và luật bán lúc mua.', 'So kết quả từng ngăn. Luật đổi về sau không áp dụng ngược cho lệnh cũ.', TINH, 'Quỹ ảo', B17],
    ['quy_ngan.ma quy_ngan.tien_mat quy_ngan.von_goc quy_ngan.nhan quy_ngan.chuyen quy_ngan.lai_chot quy_ngan.dinh_lai', 'Ba ngăn vốn', 'Tiền mặt, vốn ban đầu, tiền được nuôi, tiền đã nuôi ngăn khác, lãi đã chốt và mức lãi cao nhất từng có.', 'Vốn ròng = ban đầu + được nuôi - đã nuôi. Chỉ phần lãi vượt mức cao nhất cũ mới được chuyển, nên lúc đang gỡ lỗ ngăn giữ lại tiền.', TINH, 'Quỹ ảo', B17],
    ['quy_chuyen.at quy_chuyen.tu quy_chuyen.den quy_chuyen.usd', 'Sổ chuyển lãi', 'Lúc chuyển, từ ngăn nào sang ngăn nào, bao nhiêu tiền.', 'Xem tiền ngắn hạn đã nuôi dài hạn được bao nhiêu.', TINH, 'Quỹ ảo', B17],
    ['quy_ky.bat_dau quy_ky.ket_thuc quy_ky.dau quy_ky.cuoi', 'Chu kỳ đo mục tiêu', 'Giá trị quỹ đầu và cuối mỗi chu kỳ.', 'So các chu kỳ để biết quỹ đang tốt lên hay kém đi.', TINH, 'Quỹ ảo', B17],
    ['dt_lenh.luat dt_lenh.coin dt_lenh.chieu dt_lenh.kieu dt_lenh.ly_do dt_lenh.tin_at', 'Tín hiệu SMC', 'Bộ luật, coin, chiều 1 là mua và -1 là bán khống, kiểu phá cấu trúc và lý do vào lệnh. BOS là phá thuận xu hướng, CHoCH là phá đảo xu hướng.', 'Biết vì sao có lệnh.', 'Tính từ nến Binance đã đóng', 'Quỹ Day Trade', B112],
    ['dt_lenh.vao dt_lenh.sl dt_lenh.tp dt_lenh.het_cho dt_lenh.giu dt_lenh.so_luong dt_lenh.rui_ro_usd', 'Kế hoạch lệnh', 'Giá chờ khớp, giá cắt lỗ, giá chốt lời, hạn chờ, số giờ giữ tối đa, khối lượng và số tiền mất nếu cắt lỗ.', 'Kiểm tra rủi ro trước khi lệnh khớp.', 'Tính', 'Quỹ Day Trade', B112],
    ['dt_lenh.cat', 'Mức khóa lãi', 'Giá sẽ đóng lệnh khi quay đầu. Chỉ có khi lệnh đã lãi tới mốc khóa, và chỉ dời theo chiều có lãi.', 'Biết lệnh đang mở đã giữ được bao nhiêu lãi.', 'Tính từ nến 1 phút Binance Futures', 'Quỹ Ăn ngắn', B116],
    ['dt_lenh.tt dt_lenh.mo_at dt_lenh.dong_at dt_lenh.gia_dong dt_lenh.ly_do_dong dt_lenh.lai_usd dt_lenh.lai_r dt_lenh.gia_cuoi dt_lenh.cuoi_at dt_lenh.xet_den', 'Kết quả lệnh Day Trade', 'Trạng thái, lúc khớp, lúc đóng, lý do đóng, lãi lỗ sau phí. lai_r là lãi lỗ chia cho số tiền rủi ro.', 'So các bộ luật bằng R trung bình, vì khối lượng mỗi lệnh khác nhau.', 'Nến 15 phút Binance Futures', 'Quỹ Day Trade', B112],
    ['dt_gia_tri.at dt_gia_tri.gia_tri dt_gia_tri.scalp dt_gia_tri.lieu dt_gia_tri.ngan', 'Giá trị các quỹ Day Trade, Scalping và Ăn ngắn', 'Giá trị từng quỹ mỗi 10 phút, gồm lãi lỗ tạm tính của lệnh đang mở.', 'Thấy mức sụt giảm theo thời gian.', 'Tính', 'Quỹ Day Trade', B112],
    ['btc_lenh.vao_ma btc_lenh.ra_ma btc_lenh.chieu btc_lenh.ly_do btc_lenh.tin_at', 'Bộ BTC', 'Cách vào, cách thoát, chiều 1 là mua và -1 là bán khống, lý do và lúc có tín hiệu. Mỗi tín hiệu tạo một lệnh cho từng cách thoát.', 'So các mốc chốt lời trên cùng một tín hiệu.', 'Tính từ nến Aster đã đóng', 'BTC Day Trading', B125],
    ['btc_lenh.vao btc_lenh.sl btc_lenh.tp btc_lenh.cat btc_lenh.het_cho btc_lenh.giu btc_lenh.ky_quy btc_lenh.don_bay', 'Kế hoạch lệnh BTC', 'Giá vào, cắt lỗ, chốt lời, mức khóa lãi, hạn chờ, số giờ giữ, ký quỹ và đòn bẩy. Bộ không cắt lỗ thì sl là giá thanh lý.', 'Giá trị lệnh bằng ký quỹ nhân đòn bẩy.', 'Tính', 'BTC Day Trading', B125],
    ['btc_lenh.id btc_lenh.tt btc_lenh.mo_at btc_lenh.dong_at btc_lenh.gia_dong btc_lenh.ly_do_dong btc_lenh.lai_usd btc_lenh.xet_den', 'Kết quả lệnh BTC', 'Trạng thái, lúc khớp, lúc đóng, lý do đóng và lãi lỗ USD sau phí. thanh_ly là mất hết ký quỹ.', 'Dưới 30 lệnh thì chưa so được các bộ.', 'Nến 1 phút Aster', 'BTC Day Trading', B125],
    ['theo_dau.ngan theo_dau.lan_dau theo_dau.lan_cuoi theo_dau.so_lan theo_dau.gia_dau theo_dau.gia theo_dau.tk_dau theo_dau.thanh_khoan theo_dau.von_hoa theo_dau.tuoi_ngay theo_dau.trang_thai', 'Theo dấu dài hạn', 'Token hợp ngăn nào, thấy từ khi nào, bao nhiêu lần, giá và thanh khoản lúc đầu và hiện tại. Tuổi tính từ lúc tạo pool.', 'Ngăn tuần cần quan sát từ 2 giờ, ngăn tháng từ 24 giờ. Vốn hóa có thể là FDV khi nguồn không cho vốn hóa.', 'GeckoTerminal', 'Quỹ ảo', B17],
    ['theo_dau.diem theo_dau.ly_do tim_token.diem', 'Điểm dấu hiệu', 'Tổng năm dấu hiệu, mỗi dấu hiệu tối đa 20: người mua so với người bán, nhịp giao dịch, thanh khoản so với vốn hóa, độ bền, giá chưa chạy quá xa.', 'Mua từ 60 điểm ở ngăn tuần và 65 điểm ở ngăn tháng. Trọng số là điểm khởi đầu, cần kết quả thật để kiểm chứng.', TINH, 'Quỹ ảo', B17],
    ['theo_dau.rui_ro theo_dau.xet_at', 'Thẩm định khi theo dấu', 'Kết quả thẩm định hợp đồng gần nhất và lúc xét.', 'Token bị chặn thì không chiến lược dài hạn nào mua. Xét lại sau 24 giờ.', 'GoPlus', 'Quỹ ảo', B18],
    ['luat_ngan.ngan luat_ngan.tu_at luat_ngan.den_at luat_ngan.luat luat_ngan.ly_do', 'Luật ngăn tuần và tháng', 'Mức chốt, cắt lỗ, thời gian giữ, điểm mua tối thiểu, thời gian dùng và lý do đổi.', 'Chưa có dòng nào nghĩa là đang dùng luật khởi đầu. Cần 60 token đã theo dõi đủ 5 ngày cho ngăn tuần, 10 ngày cho ngăn tháng.', TINH, 'Quỹ ảo', B19],
    ['thach_dau.tao_at thach_dau.ket_at thach_dau.tham_so thach_dau.ly_do', 'Chiến lược tự sinh', 'Lúc sinh, lúc bị loại, các ngưỡng và lý do.', 'Hiện ở Đấu chiến lược với tên Tự sinh số mấy. Thắng rõ thì ngăn ngày chuyển sang dùng.', TINH, 'Quỹ ảo', B19],
    ['cl_vi_the.dau_hieu', 'Dấu hiệu lúc mua', 'Điểm, tuổi, vốn hóa, dòng người mua và giá 24 giờ lúc chiến lược dài hạn mua.', 'Dùng để học dấu hiệu nào đi trước token tăng mạnh.', TINH, 'Quỹ ảo', B19],
    ['cl_vi_the.ma cl_vi_the.tham_so', 'Chiến lược thi đấu', 'Lệnh ảo này thuộc chiến lược nào và dùng ngưỡng nào.', 'Xem bảng ở Quỹ ảo, tab Đấu chiến lược.', TINH, 'Quỹ ảo', B16],
    ['cl_vi_the.mua_at cl_vi_the.gia_mua cl_vi_the.so_luong cl_vi_the.con_lai cl_vi_the.buoc cl_vi_the.dong_at cl_vi_the.ly_do_ban', 'Lệnh thi đấu', 'Lúc mua, giá mua sau phí, lượng còn giữ, mốc đã chốt, lúc bán và lý do.', 'Luật khớp lệnh giống quỹ chính nên so được với nhau.', TINH, 'Quỹ ảo', B16],
    ['cl_vi_the.von', 'Vốn của lệnh thi đấu', 'Số tiền ảo mua lệnh này: 50 USD với các bộ SMC, 40 USD với các bộ khác.', 'Dùng để tính tỷ lệ lãi và sổ theo ngày.', TINH, 'Quỹ ảo', B122],
    ['cl_vi_the.thu_ve cl_vi_the.dang_co cl_vi_the.dinh_x', 'Kết quả thi đấu', 'Tiền đã thu, tiền thu được nếu bán ngay và đỉnh x.', 'Lãi mỗi lệnh = (đã thu + đang có) / vốn của lệnh trừ 1. Chỉ tin khi cột Kiểm định đạt đủ bảy điều kiện.', TINH, 'Quỹ ảo', B16],
    ['dt_lenh.id cl_vi_the.id cl_vi_the.token_id cl_vi_the.tim_id tac_tu.id tim_token.id tim_token.token_id gia_theo_doi.token_id tim_gia.token_id quy_dot.id quy_ngan.dot_id quy_chuyen.id quy_chuyen.dot_id quy_ky.id quy_ky.dot_id theo_dau.token_id luat_ngan.id thach_dau.id quy_vi_the.id quy_vi_the.dot_id quy_vi_the.tim_id quy_vi_the.token_id quy_vi_the.bo_loc_id quy_khop.id quy_khop.vi_the_id quy_gia_tri.dot_id bo_loc.id', 'Mã nối của quỹ ảo', 'Số nội bộ nối lượt tìm, lệnh, đợt và bộ lọc.', 'Dùng khi tự truy vấn cơ sở dữ liệu.', TINH, 'Dữ liệu lưu', B13],
  ]),
  ...n('Kỹ thuật', [
    ['tokens.id pools.id pools.token_id pool_ref_log.id pool_ref_log.token_id sightings.id sightings.token_id sightings.pool_id chain_events.id chain_events.token_id chain_events.pool_id observations.id observations.token_id observations.pool_id observations.event_id strategies.id config_versions.id calls.id calls.token_id calls.pool_id calls.obs_id call_state.call_id call_windows.call_id milestones.id milestones.call_id milestones.obs_id call_flags.id call_flags.call_id call_flags.obs_id call_flags.event_id outbox.id outbox.call_id source_gaps.id topics.id topics.topic_id candles.pool_id scores.token_id scores.pool_id watchlist.token_id smoke.id', 'Mã liên kết', 'Số thứ tự nội bộ nối các bảng với nhau.', 'Chỉ cần khi ghép các tệp CSV.', TINH, 'CSV'],
    ['observations.source observations.source_ref calls.source calls.source_ref', 'Nguồn của mẫu', 'Nguồn trả số liệu và liên kết hoặc danh sách cụ thể.', 'Truy ngược một con số về nơi lấy.', TINH, 'CSV Quan sát'],
    ['observations.observed_at observations.received_at', 'Lúc quan sát và lúc nhận', 'Thời điểm của số liệu và lúc ứng dụng nhận. Hai nguồn danh sách không ghi giờ nên hai số bằng nhau.', 'Phát hiện dữ liệu cũ.', TINH, 'CSV Quan sát'],
    ['outbox.dedupe strategies.hash strategies.created_at config_versions.kind config_versions.hash config_versions.json config_versions.created_at checkpoints.source checkpoints.value checkpoints.updated_at settings.key settings.value source_status.source source_gaps.source', 'Trạng thái nội bộ', 'Khóa chống trùng tin, phiên bản cấu hình, điểm đọc tiếp của từng luồng và thiết lập máy.', 'Giúp ứng dụng chạy tiếp đúng chỗ sau khi khởi động lại.', TINH, 'Dữ liệu lưu'],
  ]),
];

/** Cột chỉ có trong tệp CSV, không trùng tên cột nào trong cơ sở dữ liệu. */
export const COT_CSV: Record<string, string> = {
  so_call: 'Số call của token', phien_ban: 'Phiên bản chiến lược', pool: 'Địa chỉ pool', co: 'Các cờ rủi ro, dạng loại:mức:trạng thái',
  he_so: 'Tính theo x_gia hay x_von_hoa', moc: 'Mốc x đang thống kê', cua_so: 'Cửa sổ 24 giờ, 7 ngày hoặc 30 ngày',
  tong_call: 'Tổng số call, kể cả call không xét được', khong_xet: 'Call vô hiệu hoặc thiếu số gốc', chua_ket_thuc: 'Call còn trong cửa sổ', da_dat_chua_ket_thuc: 'Trong số chưa kết thúc, đã đạt mốc',
  du_tuoi: 'Call đã kết thúc cửa sổ', dat_du_tuoi: 'Trong số đã kết thúc, đạt mốc', ty_le_du_tuoi: 'dat_du_tuoi chia du_tuoi; 0,25 là 25%',
  du_do_phu: 'Call đã kết thúc và có đủ mẫu giá', dat_du_do_phu: 'Trong số đủ mẫu, đạt mốc', ty_le_du_do_phu: 'dat_du_do_phu chia du_do_phu; đáng tin hơn ty_le_du_tuoi',
  thieu_du_lieu: 'Call đã kết thúc nhưng không đủ mẫu để kết luận', sup_giam_80: 'Call đã kết thúc từng còn 20% giá trị gốc hoặc thấp hơn', mat_thanh_khoan: 'Call đã kết thúc có cờ mất thanh khoản',
};

export type Nhan = [ma: string, ten: string, nghia: string];
export const NHAN: { nhom: string; ma: string; muc: Nhan[] }[] = [
  { nhom: 'Cờ rủi ro', ma: 'co', muc: [
    ['mat_thanh_khoan', 'Mất thanh khoản', 'Thanh khoản xuống dưới ngưỡng và giảm mạnh so với lúc call ở hai mẫu liên tiếp. Giá hiển thị khi đó khó dùng để khớp lệnh.'],
    ['dev_ban', 'Ví dev đã bán', 'Có giao dịch swap bán của ví tạo token. Đây là bằng chứng trên chuỗi.'],
    ['dev_chuyen', 'Ví dev chuyển token đi', 'Ví tạo gửi token sang ví khác. Chưa phải bán, nhưng nên xem ví nhận.'],
    ['dev_giam_so_du', 'Số dư ví dev giảm', 'Số dư giảm nhưng chưa tìm ra giao dịch giải thích.'],
    ['giam_tu_call', 'Giảm từ call', 'Giá đã giảm tới mức cấu hình (mặc định 50% và 80%) so với lúc call.'],
    ['giam_tu_dinh', 'Giảm từ đỉnh', 'Giá đã giảm tới mức cấu hình so với đỉnh sau call.'] ] },
  { nhom: 'Sự kiện trên chuỗi', ma: 'su_kien', muc: [
    ['create', 'Tạo token', 'Token vừa được tạo trên Pump.fun.'], ['buy', 'Mua', 'Lệnh mua đã đọc từ giao dịch.'], ['sell', 'Bán', 'Lệnh bán đã đọc từ giao dịch.'],
    ['complete', 'Hoàn tất bonding curve', 'Bonding curve đã bán hết, token sắp chuyển DEX.'], ['migrate', 'Chuyển sang PumpSwap', 'Thanh khoản được chuyển sang pool DEX.'], ['pool_init', 'Tạo pool', 'Pool Raydium mới.'],
    ['fee_claim', 'Nhận phí', 'Người tạo nhận phí giao dịch.'], ['fee_distribute', 'Phân phối phí', 'Phí được chia cho các ví đã khai báo.'],
    ['transfer', 'Chuyển token', 'Ví dev gửi token sang ví khác.'], ['dev_balance_drop', 'Số dư ví dev giảm', 'Đo từ số dư ví, chưa có giao dịch giải thích.'] ] },
  { nhom: 'Kết quả của call', ma: 'ket_qua', muc: [
    ['dat', 'Đạt', 'Mốc đã được xác nhận trong cửa sổ.'], ['khong_dat', 'Không đạt', 'Cửa sổ đã kết thúc, đủ mẫu và không thấy mốc.'], ['chua_ket_thuc', 'Chưa kết thúc', 'Còn trong thời gian theo dõi.'],
    ['thieu_du_lieu', 'Thiếu dữ liệu', 'Cửa sổ đã kết thúc nhưng không đủ mẫu để kết luận.'], ['khong_xet', 'Không xét', 'Call vô hiệu, hoặc thiếu số gốc cho hệ số này.'] ] },
  { nhom: 'Quỹ ảo: quyết định khi tìm thấy', ma: 'quyet_dinh', muc: [
    ['mua', 'Đã mua ảo', 'Token đạt mọi điều kiện và quỹ còn chỗ.'], ['cho_smc', 'Chờ tín hiệu SMC', 'Chưa mua. Ngăn ngày chờ 2 giờ rồi chỉ mua khi giá tạo đáy cao hơn và phá đỉnh.'], ['bo_loc_loai', 'Bộ lọc loại', 'Không đạt ít nhất một điều kiện. Vẫn được theo dõi để đánh giá bộ lọc.'], ['da_mua_trong_dot', 'Đang giữ hoặc vừa mua', 'Token đang được giữ ở một ngăn, hoặc ngăn này vừa mua trong 7 ngày qua.'],
    ['sap_het_dot', 'Sắp hết đợt', 'Chỉ còn ở dữ liệu trước bản 1.7.0.'], ['du_vi_the', 'Đủ số lệnh đang giữ', 'Quỹ đang giữ số lệnh tối đa.'], ['du_lenh_gio', 'Đủ số lệnh trong giờ', 'Đã mua đủ số lệnh cho phép trong 60 phút qua.'],
    ['du_lenh_ngay', 'Đủ số lệnh trong ngày', 'Ngăn tuần mua tối đa 3 lệnh, ngăn tháng 2 lệnh mỗi 24 giờ.'], ['ngan_tam_nghi', 'Ngăn tạm nghỉ vì lỗ', 'Chỉ còn ở dữ liệu trước bản 1.22.0. Quỹ không còn ngừng mua vì lỗ.'], ['theo_doi', 'Đang theo dấu', 'Chưa đủ điểm hoặc chưa đủ thời gian quan sát.'],
    ['rui_ro', 'Chặn vì rủi ro', 'Thẩm định hợp đồng thấy dấu hiệu không bán được hoặc bị can thiệp.'], ['het_tien', 'Hết tiền mặt', 'Tiền còn lại không đủ một lệnh 5 USD.'], ['cho_chot_dot', 'Chờ chốt đợt cũ', 'Chỉ còn ở dữ liệu trước bản 1.7.0.'] ] },
  { nhom: 'Quỹ ảo: lý do bán', ma: 'ly_do_ban', muc: [
    ['chot_lan_1', 'Chốt lời lần 1', 'Giá đạt mốc chốt đầu tiên, bán một phần.'], ['chot_lan_2', 'Chốt lời lần 2', 'Giá đạt mốc chốt thứ hai, bán thêm một phần.'], ['cat_lo', 'Cắt lỗ', 'Giá xuống dưới mức cắt lỗ trước khi chốt lời lần nào.'],
    ['giam_tu_dinh', 'Giảm từ đỉnh', 'Đã chốt lời ít nhất một lần, rồi giá giảm quá mức cho phép từ đỉnh.'], ['het_gio', 'Hết thời gian giữ', 'Giữ quá lâu mà chưa có tín hiệu bán khác.'], ['mat_thanh_khoan', 'Mất thanh khoản', 'Pool còn dưới 1.000 USD, gần như không bán được.'], ['het_ngay', 'Đóng cuối ngày', 'Lệnh SMC phải đóng trong ngày, bán ở giá đầu tiên đo được sau 0 giờ Việt Nam.'], ['tut_thanh_khoan', 'Thanh khoản tụt', 'Pool chỉ còn dưới 70% so với lúc mua, bán hết để thoát trước khi cạn.'], ['het_dot', 'Hết đợt', 'Chỉ còn ở dữ liệu trước bản 1.7.0.'] ] },
  { nhom: 'Quỹ ảo: kết quả của lượt tìm', ma: 'ket_qua_tim', muc: [
    ['x10', 'Đạt x10', 'Đỉnh từ 10 lần giá lúc tìm.'], ['x5', 'Đạt x5', 'Đỉnh từ 5 lần đến dưới 10 lần.'], ['x2', 'Đạt x2', 'Đỉnh từ 2 lần đến dưới 5 lần.'], ['khong_dat', 'Không đạt x2', 'Theo dõi đủ 7 ngày mà chưa tới x2.'], ['chet', 'Mất thanh khoản', 'Chưa tới x2 thì pool gần như bị rút hết.'] ] },
  { nhom: 'Các tác tử', ma: 'tac_tu', muc: [
    ['san_token', 'Săn token', 'Đọc danh sách token mới liên tục và chấm theo bộ lọc.'], ['rui_ro', 'Thẩm định rủi ro', 'Kiểm hợp đồng trước khi mua ảo và chặn token nguy hiểm.'], ['nghien_cuu', 'Nghiên cứu AI', 'Cho ý kiến mua hoặc bỏ với token đạt bộ lọc. Cần khóa AI.'],
    ['giao_dich', 'Giao dịch ảo', 'Mua, chốt lời, cắt lỗ trên giấy.'], ['giam_sat', 'Giám sát', 'Báo khi hết token mới, giá cũ, nguồn lỗi hoặc quỹ lỗ hơn 40%.'], ['toi_uu', 'Tối ưu bộ lọc', 'Mỗi ngày thử bộ lọc khác và đổi khi có bộ thắng rõ.'], ['bao_cao', 'Báo cáo', 'Mỗi ngày so quỹ với chỉ tiêu và ghi kịp hay chậm.'] ] },
  { nhom: 'Chiến lược thi đấu', ma: 'chien_luoc', muc: [
    ['dang_dung', 'Đang dùng', 'Bộ lọc của ngăn ngày.'],
    ['smc_tk40', 'SMC 40K', 'Chờ 2 giờ, thanh khoản từ 40.000 USD, giá tạo đáy cao hơn rồi phá đỉnh mới mua. Cắt lỗ dưới đáy, bán 30% ở x2 và 30% ở x5, thoát khi thanh khoản tụt 30%, đóng hết trong ngày.'],
    ['smc_x2', 'SMC 40K, bán hết x2', 'Vào như SMC 40K, bán hết khi lên x2.'],
    ['smc_x13', 'SMC 40K, bán hết x1.3', 'Vào như SMC 40K, bán hết khi lên x1.3.'],
    ['smc_khoa', 'SMC 40K, khóa lãi', 'Vào như SMC 40K, lên x1.3 thì khóa lãi, giá lùi 20% từ đỉnh thì bán.'],
    ['smc_tk50', 'SMC 50K', 'Như SMC 40K, thanh khoản từ 50.000 USD.'],
    ['smc_tk30', 'SMC 30K', 'Như SMC 40K, thanh khoản từ 30.000 USD.'],
    ['smc_day_tk', 'SMC 20K', 'Như SMC 40K, thanh khoản từ 20.000 USD.'],
    ['smc_2h', 'SMC 8K', 'Như SMC 40K, thanh khoản từ 8.000 USD, không xét thanh khoản tụt.'],
    ['smc_1h', 'SMC chờ 1 giờ', 'Như SMC 8K nhưng chỉ chờ 1 giờ.'],
    ['smc_song_lon', 'SMC sóng lớn', 'Chỉ tính đỉnh và đáy khi giá đổi chiều quá 30%.'],
    ['smc_pha_dinh', 'Phá đỉnh', 'Phá đỉnh gần nhất sau 2 giờ, không đòi đáy cao hơn.'],
    ['smc_khong_cat', 'SMC không cắt lỗ', 'Vào như SMC 8K nhưng không cắt lỗ.'],
    ['smc_an_ngan', 'SMC ăn ngắn', 'Vào như SMC 8K, bán hết ở x1.3.'],
    ['chot_nhanh', 'Chốt nhanh', 'Chốt 60% ở x1.5, cắt lỗ sớm, giữ tối đa 2 giờ.'],
    ['cho_x5', 'Chờ x5', 'Không chốt trước x5, chịu giảm sâu hơn.'],
    ['vao_som', 'Vào sớm', 'Token dưới 15 phút tuổi, kể cả chưa chuyển DEX.'],
    ['chac_chan', 'Chắc chắn', 'Từ 200 holder, thanh khoản cao, ít tập trung.'],
    ['dong_tien', 'Theo dòng tiền', 'Lệnh mua gấp 1.5 lệnh bán.'],
    ['ai_chon', 'AI chọn', 'Điểm AI cao hơn trung vị.'],
    ['ban_het_x2', 'Bán hết ở x2', 'Không giữ lại phần nào sau x2.'],
    ['ban_het_x3', 'Bán hết ở x3', 'Không giữ lại phần nào sau x3.'],
    ['thu_von', 'Thu vốn rồi thả', 'Bán nửa ở x2, nửa còn lại chờ x10.'],
    ['cat_lo_chat', 'Cắt lỗ chặt', 'Bán khi còn 80% giá mua.'],
    ['khong_cat_lo', 'Không cắt lỗ', 'Chờ 24 giờ dù giá giảm.'],
    ['nhieu_holder', 'Nhiều holder', 'Từ 400 holder.'],
    ['it_tap_trung', 'Ít tập trung', 'Top 10 giữ dưới 15%, dev gần như không giữ.'],
    ['von_nho', 'Vốn hóa nhỏ', 'Dưới 20 nghìn USD.'],
    ['von_lon', 'Vốn hóa lớn', 'Trên 100 nghìn USD.'],
    ['volume_manh', 'Volume mạnh', 'Volume gấp 10 lần thanh khoản.'],
    ['chin_som', 'Sống qua giờ đầu', 'Token từ 1 giờ tuổi.'],
    ['chua_len_dex', 'Chưa lên DEX', 'Mua khi còn ở bonding curve.'],
    ['ngau_nhien', 'Ngẫu nhiên', 'Mốc so sánh: mua bừa một phần tư số token.'],
    ['dai_tat_ca', 'Mua hết tầm ngắm', 'Mốc so sánh của nhóm dài hạn.'],
    ['dai_tuan', 'Luật ngăn tuần', 'Từ 60 điểm, theo dấu từ 2 giờ.'],
    ['dai_thang', 'Luật ngăn tháng', 'Từ 65 điểm, theo dấu từ 24 giờ.'],
    ['dai_diem_cao', 'Điểm cao', 'Từ 75 điểm, mua ngay.'],
    ['dai_moi_song', 'Mới qua ngày đầu', 'Tuổi từ 1 đến 7 ngày.'],
    ['dai_lau_nam', 'Sống lâu', 'Từ 60 ngày tuổi.'],
    ['dai_giam_sau', 'Mua lúc giảm', 'Giảm 10 đến 40% trong 24 giờ mà người mua vẫn nhiều hơn.'],
    ['dai_dang_tang', 'Mua lúc tăng', 'Tăng 20 đến 150% trong 24 giờ.'],
    ['dai_von_nho', 'Vốn hóa dưới 1 triệu', 'Còn nhiều chỗ để tăng.'],
    ['dai_cho_x10', 'Chờ x10', 'Không chốt trước x10, cắt lỗ khi còn 35%.'],
    ['san_tat_ca', 'Mua hết, chờ x100', 'Mốc so sánh của nhóm săn x100: mua mọi token, chỉ bán ở x100.'],
    ['san_thu_von', 'Rút vốn rồi chờ x100', 'Bán 20% ở x5 để lấy lại vốn, phần còn lại chờ x100.'],
    ['san_bac_thang', 'Bán theo bậc', 'Bán 20% ở x10, 40% ở x50, còn lại chạy tiếp.'],
    ['san_von_nho', 'Vốn hóa rất nhỏ', 'Dưới 15 nghìn USD, còn nhiều chỗ để tăng.'],
    ['san_moi_ra', 'Vừa ra đời', 'Dưới 10 phút tuổi.'],
    ['san_song_sot', 'Sống qua hai giờ', 'Từ 2 giờ tuổi mà vẫn đạt mức thanh khoản tối thiểu.'],
    ['san_dong_nguoi', 'Đông người giữ', 'Từ 300 holder.'],
    ['san_sach', 'Ví phân tán', 'Top 10 giữ dưới 15%, dev gần như không giữ.'],
    ['san_dong_tien', 'Tiền đang vào', 'Lệnh mua gấp 1.5 lệnh bán và mua ròng dương.'],
    ['san_volume', 'Giao dịch dồn dập', 'Volume gấp 10 lần thanh khoản.'],
    ['san_da_tang', 'Mua sau khi lên x3', 'Chờ token chứng tỏ sức mạnh, chấp nhận mua đắt hơn.'],
    ['san_hoi_sinh', 'Hồi sinh', 'Từng rơi hơn 70% rồi quay lại giá lúc tìm thấy.'] ] },
  { nhom: 'Kiểm định chiến lược', ma: 'kiem_dinh', muc: [
    ['du_lenh', 'Đủ số lệnh', '100 lệnh trong ngày, 40 lệnh dài hạn hoặc 500 lệnh săn x100 đã đủ tuổi.'],
    ['du_ngay', 'Đủ 28 ngày', 'Trải qua cả lúc thị trường nóng và nguội.'],
    ['co_lai', 'Có lãi chắc', 'Lãi trung bình vẫn dương sau khi trừ hai lần sai số.'],
    ['hon_moc', 'Hơn mốc rõ rệt', 'Hơn cách mua bừa ít nhất 3 lần sai số. Ngưỡng cao vì chạy 30 chiến lược thì luôn có cái thắng nhờ may.'],
    ['hai_nua', 'Lãi ở cả hai nửa', 'Nửa đầu và nửa sau thời gian đều có lãi.'],
    ['khong_nho_may', 'Không nhờ vài lệnh may', 'Bỏ 5% lệnh tốt nhất, ít nhất 3 lệnh, mà vẫn lãi. Nhóm săn x100 chỉ bỏ 1 lệnh tốt nhất, vì cách này vốn sống nhờ vài lệnh hiếm.'],
    ['chiu_phi', 'Chịu được phí thật', 'Mỗi chiều tốn thêm 3% mà vẫn lãi.'] ] },
  { nhom: 'Trạng thái tác tử', ma: 'trang_thai_tac_tu', muc: [
    ['chay', 'Đang làm', 'Hoạt động bình thường.'], ['tat', 'Đã tắt', 'Tắt trong Cấu hình.'], ['loi', 'Đang lỗi', 'Nguồn của tác tử lỗi; tự thử lại.'], ['cho_khoa', 'Chờ khóa AI', 'Thêm khóa ở Quản trị, tab Thiết lập.'], ['het_ngan_sach', 'Hết ngân sách hôm nay', 'Đã tới trần tac_tu.ngan_sach_usd_ngay; ngày mai chạy tiếp.'] ] },
  { nhom: 'Trạng thái nguồn', ma: 'nguon', muc: [
    ['ok', 'Hoạt động', 'Lần gọi gần nhất thành công và có dữ liệu.'], ['rong', 'Không có kết quả', 'Nguồn trả lời đúng nhưng danh sách trống. Không phải lỗi.'], ['mot_phan', 'Độ phủ một phần', 'Có dữ liệu nhưng biết chắc là chưa đủ. Với đồng hồ máy: giờ lệch và đã tự bù.'],
    ['cho', 'Đang chờ hạn mức', 'Nguồn yêu cầu gọi chậm lại; ứng dụng sẽ tự thử tiếp.'], ['loi', 'Nguồn lỗi', 'Lần gọi gần nhất thất bại; ứng dụng tự thử lại.'], ['khong_ho_tro', 'Không hỗ trợ', 'Nguồn không có dữ liệu cho mạng này.'], ['tat', 'Đã tắt', 'Tắt trong Cấu hình hoặc chưa thiết lập.'] ] },
  { nhom: 'Trạng thái giá theo nến ngày', ma: 'trang_thai_gia', muc: [
    ['loi', 'Dữ liệu lỗi hoặc cũ', 'Thiếu nến của ngày đang xét, hoặc nến không hợp lệ.'], ['khong_giao_dich', 'Không giao dịch', 'Volume ngày bằng 0.'], ['tang_soc', 'Tăng sốc', 'Giá đóng cửa tăng từ 20% so với ngày trước.'], ['giam_soc', 'Giảm sốc', 'Giá đóng cửa giảm từ 20% so với ngày trước.'],
    ['chua_du', 'Chưa đủ 8 nến', 'Token quá mới hoặc thiếu ngày, nên chưa chấm điểm.'], ['tang_volume', 'Tăng có volume', 'Lợi suất 7 ngày từ 10% và volume gấp 1,5 lần nền.'], ['suy_yeu', 'Suy yếu', 'Lợi suất 7 ngày từ âm 10% trở xuống.'], ['di_ngang', 'Đi ngang', 'Biên độ 7 ngày tối đa 15%, lợi suất trong khoảng 5%.'], ['chua_ro', 'Chưa rõ xu hướng', 'Không khớp trạng thái nào ở trên.'] ] },
];

export type TinhNang = { loai: 'trang' | 'nen' | 'lenh' | 'tin'; ma: string; ten: string; lam: string; dung: string; tu: string };
const t = (loai: TinhNang['loai'], ma: string, ten: string, lam: string, dung: string, tu = V1): TinhNang => ({ loai, ma, ten, lam, dung, tu });
export const TINH_NANG: TinhNang[] = [
  t('trang', 'theo-doi', 'Theo dõi', 'Danh sách token mới nhất, giá, thanh khoản, dòng tiền và cờ rủi ro.', 'Đặt Thanh khoản từ và Vốn hóa từ để bỏ bớt token quá nhỏ, rồi bấm ticker để xem chi tiết.'),
  t('trang', 'call', 'Cảnh báo', 'Mọi call, gồm cả call thất bại, với kết quả theo mốc và cửa sổ.', 'Chọn mốc và cửa sổ. Xem cột Độ phủ trước khi tin kết quả Không đạt.'),
  t('trang', 'xep-hang', 'Xếp hạng', 'Ba bảng điểm động lượng, đi ngang, biến động từ nến ngày đã đóng.', 'Chỉ có số khi token đủ 8 nến ngày. Bấm token để xem thành phần điểm.'),
  t('trang', 'chu-de', 'Chủ đề', 'Chủ đề đang có dòng tiền và token liên quan.', 'Chọn mạng và danh sách. Base chưa được nguồn hỗ trợ.'),
  t('trang', 'nghien-cuu', 'Nghiên cứu', 'So thông tin đã có lúc báo giữa nhóm đạt mốc và nhóm không đạt.', 'Cần nhiều call đã kết thúc cửa sổ. Mẫu ít thì khác biệt chưa nói lên điều gì.'),
  t('trang', 'nguon', 'Nguồn', 'Tình trạng từng nguồn, khoảng thiếu, tin Telegram, xuất CSV và sao lưu.', 'Xem đầu tiên khi dữ liệu đứng yên.'),
  t('trang', 'cau-hinh', 'Cấu hình', 'Đổi ngưỡng, bật tắt nguồn và nhóm tin.', 'Sửa rồi bấm Lưu cấu hình. Ứng dụng tự nạp lại sau vài giây.'),
  t('trang', 'day', 'Day Trade và Scalping', 'Lệnh ảo theo SMC trên coin lớn của Binance Futures: bốn quỹ, bảng so sánh các quỹ và từng bộ luật.', 'Xem cột Kết luận. Dưới 30 lệnh thì chưa nói được bộ luật nào tốt.', B112),
  t('trang', 'btc', 'BTC Day Trading', 'Mua và bán khống BTC ảo trong ngày theo SMC ở sáu mức đòn bẩy từ 20x đến 200x, trên giá Aster.', 'Mở So sánh trước, rồi vào từng đòn bẩy. Bấm một ô trong bảng để xem sổ của bộ đó.', B127),
  t('trang', 'quy', 'Quỹ ảo', 'Token bộ lọc tìm được, lệnh mua bán ảo, giá trị quỹ so với mục tiêu và nhật ký tối ưu bộ lọc.', 'Mở Tổng quan mỗi ngày. Tab Lượt tìm, mục x5 bị bỏ lỡ, cho biết bộ lọc đang sai ở đâu.', B13),
  t('trang', 'quan-tri', 'Quản trị', 'Việc cần thiết lập, từ điển thông số, hướng dẫn và nhật ký nâng cấp.', 'Mở tab Thiết lập để xem việc còn thiếu; mở Nâng cấp sau mỗi lần cập nhật.', B11),
  t('trang', 'dieu-khien', 'Điều khiển', 'Khởi động lại, tạm dừng, tắt, cập nhật website và xem nhật ký bằng nút bấm.', 'Khi thấy thông báo Có mã mới, bấm Khởi động lại.', B15),
  t('trang', 'token', 'Trang token', 'Toàn bộ thông tin của một token: đồ thị, call, mốc, cờ, pool, sự kiện, ví tạo.', 'Mở từ danh sách, hoặc dán địa chỉ vào ô tìm kiếm.'),
  t('nen', 'pumpfun:create', 'Pump.fun: tạo token', 'Nghe trực tiếp token vừa tạo.', 'Bật tắt ở Cấu hình, nguon.pumpfun.'),
  t('nen', 'pumpfun:migrate', 'Pump.fun: chuyển sang PumpSwap', 'Nghe trực tiếp token chuyển DEX.', 'Đi cùng nguon.pumpfun.'),
  t('nen', 'raydium_cpmm', 'Raydium CPMM', 'Phát hiện pool CPMM mới từ giao dịch.', 'Pool tạo không qua tài khoản phí chuẩn có thể bị sót.'),
  t('nen', 'raydium_clmm', 'Raydium CLMM', 'Lấy pool mới từ GeckoTerminal rồi kiểm tra tài khoản trên chuỗi.', 'Độ phủ một phần; không dùng để khẳng định là không có pool.'),
  t('nen', 'dexscreener', 'DEX Screener', 'Giá, vốn hóa, thanh khoản, volume của token.', 'Nguồn giá chính của call. Call mới được lấy mẫu dày hơn call cũ.'),
  t('nen', 'memerush', 'Meme Rush', 'Danh sách token theo giai đoạn trên ba mạng, kèm holder, top 10, mua ròng.', 'Mỗi danh sách tối đa 100 dòng.'),
  t('nen', 'topicrush', 'Topic Rush', 'Chủ đề nóng trên Solana và BSC.', 'Kết quả ở trang Chủ đề.'),
  t('nen', 'gia_sol', 'Giá SOL/USD', 'Quy đổi giá trị giao dịch Solana sang USD.', 'Nếu nguồn này lỗi lâu, giá từ giao dịch sẽ thiếu USD.'),
  t('nen', 'geckoterminal', 'GeckoTerminal', 'Nến ngày cho token có call hoặc đang theo dõi.', 'Đầu vào của trang Xếp hạng.'),
  t('nen', 'so_du_dev', 'Số dư ví dev', 'Kiểm tra định kỳ số token ví tạo còn giữ.', 'Chu kỳ ở vi.chu_ky_so_du_dev_phut. Chỉ có trên Solana.'),
  t('nen', 'xac_nhan', 'Mức xác nhận giao dịch', 'Kiểm lại giao dịch đã chốt hay bị đảo, và thu hồi số liệu nếu bị đảo.', 'Chạy tự động.'),
  t('nen', 'dong_ho_may', 'Đồng hồ máy tính', 'So giờ máy với giờ máy chủ rồi tự bù.', 'Đồng bộ giờ Windows để hết cảnh báo.'),
  t('nen', 'telegram', 'Telegram', 'Gửi cảnh báo và nhận lệnh trong chat của bạn.', 'Lệnh trong chat: /trangthai, /xephang, /theodoi, /bat nhóm, /tat nhóm, /ittin.'),
  t('nen', 'thiet_lap_nhanh', 'Thiết lập một chạm', 'Áp dụng bộ cấu hình gợi ý, bật sao lưu, tự chạy cùng Windows, chống ngủ và đồng bộ giờ.', 'Quản trị, tab Thiết lập, nút Dùng cấu hình gợi ý. Bỏ chọn việc bạn không muốn.', B12),
  t('nen', 'ket_noi', 'Kết nối Telegram và RPC', 'Dán token hoặc địa chỉ; ứng dụng kiểm tra, lưu vào .env và tự nạp lại.', 'Quản trị, tab Thiết lập. Khóa chỉ nằm trong tệp .env trên máy này.', B12),
  t('nen', 'sao_luu', 'Sao lưu tự động', 'Tự sao lưu theo chu kỳ và chỉ giữ vài bản tự động mới nhất.', 'Cài đặt ở nhóm sao_luu.', B12),
  t('nen', 'quy_ao', 'Quỹ ảo', 'Tìm token, mua bán ảo và đo giá mỗi 30 giây cho lệnh đang giữ.', 'Bật tắt và đổi vốn ở nhóm quy_ao. Không có lệnh thật.', B13),
  t('nen', 'toi_uu', 'Tối ưu bộ lọc mỗi ngày', 'Thử khoảng 300 bộ lọc trên dữ liệu cũ rồi kiểm chứng trên dữ liệu mới hơn. Chỉ đổi khi bộ mới thắng ở cả hai phần.', 'Cần ít nhất 200 lượt tìm đã theo dõi đủ 24 giờ. Tắt tự đổi ở quy_ao.tu_toi_uu.', B13),
  t('nen', 'goplus', 'Thẩm định hợp đồng', 'Hỏi GoPlus về token đạt bộ lọc trước khi mua ảo.', 'Miễn phí, không cần khóa. Tắt ở tac_tu.tham_dinh.', B14),
  t('nen', 'nghien_cuu', 'Nghiên cứu AI', 'Gửi số liệu công khai của token cho dịch vụ AI và ghi ý kiến.', 'Có trần chi phí mỗi ngày. Không gửi thông tin cá nhân hay khóa khác.', B14),
  t('nen', 'giam_sat', 'Giám sát và báo cáo', 'Kiểm quỹ mỗi phút, báo cáo mỗi ngày.', 'Tin gửi qua Telegram nếu đã kết nối.', B14),
  t('nen', 'day_trade', 'Day Trade và Scalping', 'Mỗi phút xem nến vừa đóng của Binance, tìm tín hiệu SMC, khớp và đóng lệnh ảo.', 'Trang Quỹ Day Trade. Tắt từng quỹ bằng quy_day_trade.bat, quy_scalping.bat, quy_scalping_rui_ro.bat và quy_an_ngan.bat trong Cấu hình.', B112),
  t('nen', 'btc', 'BTC Day Trading', 'Mỗi phút xem nến BTC vừa đóng của Aster, tìm tín hiệu, khớp lệnh ảo của mọi bộ và đóng hết trước nửa đêm.', 'Tắt bằng quy_btc.bat, đổi vốn mỗi ngày và ký quỹ ở nhóm quy_btc.', B125),
  t('nen', 'quan_tri_xa', 'Quản trị từ website', 'Nhận khóa AI, Telegram, RPC đã mã hóa từ website mỗi 30 giây, kiểm tra rồi lưu vào .env.', 'Vào website, mở Quản trị, nhập mật khẩu website rồi điền khóa. Máy phải đang chạy.', B111),
  t('nen', 'online', 'Website online', 'Gửi bản chụp quỹ ảo lên Vercel mỗi 2 phút để xem từ xa.', 'Máy tắt thì website giữ số liệu cũ và báo bộ thu thập không chạy.', B14),
  t('nen', 'san_dai', 'Theo dấu dài hạn', 'Mỗi 30 phút đọc danh sách token giao dịch nhiều, chấm điểm và mua ảo cho ngăn tuần và tháng.', 'Quỹ ảo, tab Theo dấu dài hạn. Cần bật nguồn GeckoTerminal.', B17),
  t('nen', 'dau_loai', 'Đấu chiến lược', 'Chạy song song 55 cách mua bán ảo, kiểm định từng cách và chọn cách thắng cho ngăn ngày.', 'Quỹ ảo, tab Đấu chiến lược. Tắt tự đổi ở quy_ao.tu_toi_uu.', B16),
  t('nen', 'vao_smc', 'Vào lệnh kiểu SMC trên token mới', 'Không mua lúc vừa tìm thấy. Chờ 2 giờ, thanh khoản còn từ 40.000 USD, giá tạo đáy cao hơn rồi phá đỉnh gần nhất mới mua, cắt lỗ dưới đáy đó.', 'Tắt ở quy_ao.vao_smc để quay lại cách mua ngay theo bộ lọc.', B119),
  t('nen', 'bang_smc', 'Bảng lệnh SMC', 'So năm mốc thanh khoản lúc mua và xem từng lệnh: chờ bao lâu, thanh khoản, mức cắt lỗ, đỉnh, lý do bán và lãi. Tách riêng kết quả sau khi chốt luật.', 'Quỹ ảo, tab SMC trong ngày. Chỉ phần sau khi chốt luật mới là bằng chứng.', B120),
  t('nen', 'sau_khi_ban', 'Theo dõi sau khi bán', 'Đo giá tiếp 7 ngày sau khi mua, kể cả lệnh đã cắt lỗ hay chốt lời. Cho biết bán lỗ có quá sớm không và bán lãi có quá sớm không.', 'Quỹ ảo, tab SMC trong ngày, bảng Sau khi bán. Mức cao nhất chỉ biết khi đã qua, nên hãy so cột nếu giữ thêm.', BAN),
  t('nen', 'thu_cach_thoat', 'Thử cách thoát khác', 'Chạy lại các lệnh đã vào với 13 cách cắt lỗ, chốt lời và gồng, trên giá đã ghi.', 'Quỹ ảo, tab SMC trong ngày. Đây chỉ là phép thử, không tự đổi luật. Cần khoảng 100 lệnh để kết luận.', BAN),
  t('nen', 'tong_ket_smc', 'Tổng kết SMC mỗi ngày', 'Sau 0 giờ, ghi lãi lỗ ngày vừa xong của bộ đang dùng, bộ tốt nhất và kém nhất. Đổi bộ của ngăn ngày khi có bộ hơn từ 2,5 lần sai số qua ít nhất 7 ngày và 30 lệnh.', 'Xem ở Quỹ ảo, tab Tác tử và tab SMC trong ngày. Tắt tự đổi bằng quy_ao.tu_toi_uu hoặc bấm nút chọn bộ.', B123),
  t('nen', 'so_smc_ngay', 'Sổ SMC trong ngày', 'Mỗi bộ SMC bắt đầu mỗi ngày với 1.000 USD ảo, mỗi lệnh 50 USD, đóng hết khi sang ngày mới. Có bảng lãi lỗ theo ngày, tuần, tháng.', 'Quỹ ảo, tab SMC trong ngày. Không mua trong giờ cuối ngày. Không ngừng khi lỗ.', B122),
  t('nen', 'thoat_thanh_khoan', 'Thoát khi thanh khoản tụt', 'Lệnh SMC bán hết khi pool chỉ còn dưới 70% so với lúc mua.', 'Áp dụng cho các bộ có mốc từ 20.000 USD trở lên.', B121),
  t('nen', 'co_lenh_rui_ro', 'Cỡ lệnh theo rủi ro', 'Điểm cắt lỗ càng xa thì mua càng ít, để mỗi lệnh chạm cắt lỗ mất khoảng 2,5% ngăn ngày.', 'Giá có thể nhảy qua mức cắt nên lỗ thật có lúc lớn hơn.', B120),
  t('nen', 'don_dep', 'Dọn dữ liệu', 'Xóa mẫu cũ của token không có call và không được theo dõi.', 'Số ngày giữ ở theo_doi.giu_du_lieu_tho_ngay. Dữ liệu của call được giữ.'),
  t('lenh', 'start', 'npm start', 'Chạy web và bộ thu thập.', 'Bình thường không cần: bấm đúp biểu tượng Meme Radar rồi dùng trang Điều khiển.'),
  t('lenh', 'demo', 'npm run demo', 'Xem dữ liệu mẫu, không gọi mạng.', 'Dừng bản đang chạy trước.'),
  t('lenh', 'seed-demo', 'npm run seed-demo', 'Tạo lại dữ liệu mẫu.', 'Không đụng dữ liệu thật.'),
  t('lenh', 'web', 'npm run web', 'Chỉ mở web, không thu thập.', 'Xem lại dữ liệu đã lưu.'),
  t('lenh', 'collect', 'npm run collect', 'Chỉ chạy bộ thu thập.', 'Dùng khi không cần giao diện.'),
  t('lenh', 'cli', 'npm run cli -- mo-phong', 'Tạo call mô phỏng tại thời điểm T, hoặc nhập nến CSV bằng nhap-nen.', 'npm run cli -- mo-phong --token ĐỊA_CHỈ --luc 2026-12-27T10:00:00Z'),
  t('lenh', 'smoke', 'npm run smoke', 'Thử trực tiếp từng nguồn và lưu bằng chứng.', 'Chạy khi nghi nguồn đã đổi. Kết quả ở trang Nguồn.'),
  t('lenh', 'replay', 'npm run replay', 'Phát lại tệp sự kiện vào cơ sở dữ liệu riêng.', 'npm run replay -- --file fixtures/luong-dau-tien.jsonl'),
  t('lenh', 'backfill', 'npm run backfill', 'Lấy nến ngày, hoặc đọc giao dịch đầu tiên từ chuỗi.', 'npm run backfill -- --token ĐỊA_CHỈ (thêm --nguon chuoi để đọc từ chuỗi)'),
  t('lenh', 'backup', 'npm run backup', 'Sao lưu dữ liệu và cấu hình vào data/backups.', 'Chạy được khi ứng dụng đang mở. Không chép tệp .env.'),
  t('lenh', 'restore', 'npm run restore', 'Khôi phục từ một bản sao lưu.', 'Dừng ứng dụng trước. npm run restore -- --thu-muc data/backups/TÊN_BẢN_SAO'),
  t('lenh', 'toi-uu', 'npm run toi-uu', 'Chạy lại bước tối ưu bộ lọc của hôm nay.', 'Bình thường không cần; ứng dụng tự chạy mỗi ngày một lần.', B13),
  t('lenh', 'len-online', 'npm run len-online', 'Đưa website quỹ ảo lên Vercel.', 'Bạn tự đăng nhập Vercel và đồng ý điều khoản trong lúc lệnh chạy.', B14),
  t('lenh', 'len-vps', 'npm run len-vps root@địa-chỉ', 'Cài hoặc cập nhật ứng dụng trên VPS Linux để chạy 24/24.', 'Chạy lại để cập nhật; dữ liệu trên VPS được giữ.', B14),
  t('lenh', 'typecheck', 'npm run typecheck', 'Kiểm tra kiểu của mã nguồn.', 'Dành cho người sửa mã.'),
  t('lenh', 'test', 'npm test', 'Chạy toàn bộ bài kiểm tra.', 'Dành cho người sửa mã. Cũng báo lỗi nếu trang Quản trị chưa được cập nhật.'),
  t('tin', 'call_moi', 'Call mới', 'Token vừa vượt mọi điều kiện.', 'Đây là tin đầu tiên của mỗi token; các tin sau trả lời vào tin này.'),
  t('tin', 'moc_x', 'Mốc x', 'Đạt x2, x5, x10...', 'Đổi danh sách ở moc.danh_sach.'),
  t('tin', 'sut_giam', 'Sụt giảm', 'Giảm tới mức cấu hình từ call hoặc từ đỉnh.', 'Đổi mức ở nhóm sut_giam.'),
  t('tin', 'mat_thanh_khoan', 'Mất thanh khoản', 'Pool gần như bị rút hết.', 'Nên giữ bật.'),
  t('tin', 'vi_dev', 'Ví dev', 'Ví tạo bán, chuyển hoặc giảm số dư.', 'Chỉ có trên Solana.'),
  t('tin', 'ca_voi', 'Cá voi', 'Giao dịch lớn từ mức vi.ca_voi_usd.', 'Mặc định tắt vì nhiều tin.'),
  t('tin', 'phi', 'Phí', 'Nhận hoặc phân phối phí của token có call.', 'Mặc định tắt.'),
  t('tin', 'token_moi', 'Token mới', 'Mỗi token vừa tạo.', 'Mặc định tắt vì có thể tới hàng chục tin mỗi phút.'),
  t('tin', 'chuyen_dex', 'Chuyển DEX', 'Token chuyển sang sàn DEX.', 'Mặc định tắt.'),
  t('tin', 'quy_ao', 'Quỹ ảo', 'Báo cáo mỗi ngày và cảnh báo giám sát.', 'Bật tắt trong chat bằng /bat quyao, /tat quyao.', B14),
];

export const CACH_DOC: [string, string][] = [
  ['Kiểm tra dữ liệu có mới không', 'Trên trang token, xem dòng Cập nhật. Nếu có chữ "dữ liệu cũ", mở trang Nguồn trước khi đọc tiếp.'],
  ['Xác nhận đúng token', 'So địa chỉ, không so ticker. Mở Explorer để đối chiếu.'],
  ['Đọc giá cùng thanh khoản', 'Giá tăng mạnh trên pool vài nghìn USD có thể chỉ do một lệnh nhỏ. Xem thanh khoản trước, rồi mới xem x.'],
  ['Xem ai đang giữ', 'Đọc Holder, Top 10 và Ví dev. Tỷ lệ tập trung cao nghĩa là ít ví quyết định được giá.'],
  ['Đọc lý do cảnh báo', 'Bảng Lý do cảnh báo cho biết token vượt ngưỡng nào, nhiều hay sát mức.'],
  ['Đọc kết quả sau call', 'So hiện tại với đỉnh và đáy. Đỉnh x10 nhưng hiện tại x0,2 nghĩa là đã mất gần hết mức tăng.'],
  ['Xem cờ rủi ro và bằng chứng', 'Mất thanh khoản và Ví dev đã bán là hai cờ nặng nhất. Mở chữ ký giao dịch để tự kiểm chứng.'],
  ['Kết luận cẩn thận', 'Độ phủ thấp hoặc Chờ xác minh nghĩa là chưa đủ căn cứ. Các số ở đây mô tả điều đã quan sát, không phải lời khuyên mua bán.'],
];

/** Bản mới đặt lên đầu. `dau` là dấu vân tay của mọi thông số và tính năng ở bản đó; test báo lỗi khi có thay đổi mà chưa ghi bản mới. */
export const NANG_CAP: { ban: string; ngay: string; dau: string; muc: string[] }[] = [
  { ban: BAN, ngay: '2026-12-29', dau: '37b06c3583cb', muc: [
    'BTC Day Trading thành trang riêng, mỗi mức đòn bẩy 20x, 40x, 50x, 100x, 150x và 200x một tab, chạy song song với sổ riêng.',
    'Tab So sánh đặt sáu mức cạnh nhau: khoảng giá tới khi cháy, phí tính theo ký quỹ, cách đánh hợp nhất, kết quả thử 2 năm và lãi lỗ từng ngày.',
    'Chốt lời theo ký quỹ tính đúng cho từng đòn bẩy, thêm mốc +200% và +300%. Cắt lỗ được kéo sát lại nếu quá gần mức cháy.' ] },
  { ban: '1.26.1', ngay: '2026-12-29', dau: 'ae7c699aae60', muc: ['BTC đòn bẩy: ký quỹ mỗi lệnh đổi từ 100 xuống 50 USD, đòn bẩy 20 lần, giá trị lệnh 1.000 USD. Bảng thử 2 năm tính theo mức ký quỹ đang dùng.'] },
  { ban: B126, ngay: '2026-12-29', dau: 'ae7c699aae60', muc: [
    'BTC đòn bẩy đánh trong ngày: mỗi ngày nạp lại vốn, ngừng vào lệnh lúc 22 giờ, đóng hết trước nửa đêm và rút.',
    'Thay cách vào cũ bằng 12 cách đánh trong ngày, thêm 3 gói gộp nhiều cách vào để hầu như ngày nào cũng có lệnh.',
    'Bảng nạp rút từng ngày, bấm một ngày để xem lệnh. Kết quả thử 2 năm tính theo lãi mỗi ngày.' ] },
  { ban: B125, ngay: '2026-12-29', dau: '7e09591e0343', muc: [
    'Tab BTC đòn bẩy trong trang Day Trade và Scalping: mua và bán khống BTC ảo, đòn bẩy 20 lần, giá thật của Aster trên BNB Chain.',
    '165 bộ chạy song song: 11 cách vào lệnh SMC nhân 15 cách thoát, gồm bảy mốc theo rủi ro, ba mốc theo ký quỹ, ba cách khóa lãi và hai cách không cắt lỗ.',
    'Kèm kết quả thử từng bộ trên 2 năm nến 1 phút, chia bốn kỳ sáu tháng.' ] },
  { ban: B124, ngay: '2026-12-28', dau: 'a735eefb1ee9', muc: [
    'Tab SMC trong ngày theo dõi tiếp mọi lệnh đã bán trong 7 ngày: nếu giữ thì lãi lỗ bao nhiêu, có hồi về giá mua không, có tăng tiếp không.',
    'Thêm bảng thử 13 cách thoát trên cùng các lệnh: đổi mức cắt lỗ, đổi cách chốt lời, gồng hết, ở ba thời hạn cuối ngày, 24 giờ và 7 ngày.',
    'Đường giá từng lệnh vẽ tiếp phần sau khi bán bằng nét đứt.' ] },
  { ban: B123, ngay: '2026-12-28', dau: '491bc60cb00b', muc: [
    'Tab SMC trong ngày có biểu đồ vốn trong ngày, đường giá từng lệnh với điểm mua, điểm bán, mức cắt lỗ, và bảng lãi lỗ từng ngày của cả tám bộ.',
    'Chia lệnh theo lý do bán, giờ mua, mạng, thanh khoản, thời gian chờ và khoảng cắt lỗ để thấy lãi lỗ đến từ đâu.',
    'Sau 0 giờ mỗi ngày hệ thống tổng kết và chỉ đổi bộ của ngăn ngày khi có bộ hơn rõ. Có nút tự chọn bộ.',
    'Thêm hai cài đặt: vốn đầu ngày và số tiền mỗi lệnh của sổ SMC.' ] },
  { ban: B122, ngay: '2026-12-28', dau: 'bcb1d5b10ce7', muc: [
    'Tab SMC trong ngày: mỗi bộ bắt đầu mỗi ngày với 1.000 USD ảo, mỗi lệnh 50 USD, đóng hết trong ngày. Có bảng lãi lỗ theo ngày, tuần, tháng.',
    'Bỏ quy tắc ngừng mua khi ngăn lỗ quá 20%.',
    'Thêm ba cách chốt lời để so: bán hết ở x1.3, bán hết ở x2 và khóa lãi khi giá lùi 20% từ đỉnh.' ] },
  { ban: B121, ngay: '2026-12-28', dau: 'c9c0e292081e', muc: [
    'Ngăn ngày nâng mốc thanh khoản lúc mua từ 20.000 lên 40.000 USD.',
    'Tab Lệnh SMC so năm mốc thanh khoản: 8, 20, 30, 40 và 50 nghìn USD. Cả năm cùng chạy trong Đấu chiến lược.',
    'Lệnh SMC bán hết khi thanh khoản tụt quá 30% so với lúc mua.' ] },
  { ban: B120, ngay: '2026-12-28', dau: '47a83ce48928', muc: [
    'Thêm tab Lệnh SMC trong Quỹ ảo: xem từng lệnh, kết quả khi bỏ lệnh lãi nhất và kết quả sau khi chốt luật.',
    'Ngăn ngày chỉ mua khi pool còn từ 20.000 USD. Điểm cắt lỗ càng xa thì mua càng ít.' ] },
  { ban: B119, ngay: '2026-12-28', dau: '6743cb8beccd', muc: [
    'Ngăn ngày không mua token ngay lúc tìm thấy nữa. Chờ 2 giờ, giá tạo đáy cao hơn và phá đỉnh thì mới mua, cắt lỗ dưới đáy đó.',
    'Thêm 6 chiến lược kiểu SMC vào Đấu chiến lược, gồm bản không cắt lỗ và bản ăn ngắn để so sánh.' ] },
  { ban: B118, ngay: '2026-12-28', dau: '3655472cc382', muc: [
    'Quỹ Ăn ngắn dùng bộ Linh hoạt: lệnh chạy càng xa càng được thở, trả lại tối đa 30% mức lãi tốt nhất.',
    'Gồng lỗ có trần cứng là 1% vốn mỗi lệnh. Cấu trúc 15 phút đảo chiều thì cắt sớm, không chờ tới trần.' ] },
  { ban: B117, ngay: '2026-12-28', dau: '3655472cc382', muc: [
    'Quỹ Ăn ngắn có thêm bộ khóa lãi sớm: lãi tới 0,5R là khóa, giá quay đầu 0,2R thì đóng, không giới hạn số lệnh trong ngày.' ] },
  { ban: B116, ngay: '2026-12-28', dau: '3655472cc382', muc: [
    'Quỹ Ăn ngắn không chốt cố định nữa. Lãi tới 1R thì khóa lãi, giá còn chạy thì mức khóa dời theo, giá quay đầu 0,5R thì đóng.',
    'Thêm bộ khóa lãi từ 2R và giữ qua đêm. Bộ chốt cố định 1R vẫn chạy để so sánh.',
    'Bảng lệnh đang mở ghi mức khóa lãi hiện tại.' ] },
  { ban: B115, ngay: '2026-12-28', dau: '4a7d73da2b4e', muc: [
    'Quỹ Ăn ngắn: 1.000 USD ảo, chốt lời bằng rủi ro, ngày đã lãi thì nghỉ, đóng hết trước nửa đêm giờ Việt Nam.',
    'Có một bộ chạy kiểu binary option, đúng 1 giờ là đóng, để so sánh.',
    'Bảng so sánh có thêm dòng số ngày lãi.' ] },
  { ban: B114, ngay: '2026-12-28', dau: '400c2b7a38bf', muc: [
    'Quỹ Scalping rủi ro: 1.000 USD ảo, mỗi lệnh rủi ro 3% vốn, chốt lời 5 lần rủi ro. Năm bộ luật khác chạy song song, có bộ chốt lời 10 lần.',
    'Bảng so sánh có thêm cột thứ ba. Kết quả thử của các bộ scalping nay tính trên 10 tháng thay vì 5 tháng.' ] },
  { ban: B113, ngay: '2026-12-28', dau: 'a75f56d538ac', muc: [
    'Quỹ Scalping: 1.000 USD ảo, vào lệnh FVG trên nến 5 phút, đóng trong tối đa 6 giờ. Năm bộ luật khác chạy song song, gồm hai bộ nến 1 phút.',
    'Trang Day Trade và Scalping có bảng so sánh hai quỹ cạnh nhau.',
    'Scalping bỏ mọi lệnh có khoảng cắt lỗ dưới 0,4%, vì phí ăn hết phần lãi.' ] },
  { ban: B112, ngay: '2026-12-28', dau: '9bf3e095d36f', muc: [
    'Quỹ Day Trade: 1.000 USD ảo, giao dịch 10 coin lớn trên giá Binance Futures theo phương pháp SMC.',
    'Tám bộ luật SMC chạy song song, mỗi bộ một sổ riêng, so với kết quả thử trên hai năm dữ liệu.',
    'Vào Quỹ Day Trade trên máy hoặc website. Tin khớp và đóng lệnh gửi qua Telegram khi đã kết nối.' ] },
  { ban: B111, ngay: '2026-12-28', dau: '62ea2e68a062', muc: [
    'Trang Quản trị trên website: nhập khóa AI, Telegram và RPC từ xa, không phải sửa tệp .env.',
    'Khóa được mã hóa trên trình duyệt; website và nơi lưu không đọc được, chỉ máy chạy ứng dụng mở được.',
    'Đổi mật khẩu website ngay trên website. Quên thì bấm Dùng lại mật khẩu ban đầu ở trang Điều khiển.' ] },
  { ban: B110, ngay: '2026-12-28', dau: 'dc5dbc8b07ed', muc: [
    '12 chiến lược săn x100: không cắt lỗ, giữ tới 30 ngày, trong đó có mua sau khi token đã lên x3 và mua token hồi sinh.',
    'Bảng đo tỷ lệ token lên x10, x20, x50, x100 và tỷ lệ cần để hòa vốn.',
    'Nhóm săn x100 được tính đủ lãi của token hiếm, không chặn trần x10 như hai nhóm kia.',
    'Kết quả kiểm định chỉ xét theo tuổi lệnh, để lệnh lỗ nhanh không vào sổ trước. Đỉnh giá chỉ tính khi token còn thanh khoản.' ] },
  { ban: B19, ngay: '2026-12-28', dau: '6e15e569ea4b', muc: [
    'Mức chốt lời, cắt lỗ và thời gian giữ không còn cố định: mỗi ngày hệ thống tự dò lại cho cả ba ngăn, từ x1.3 đến x50.',
    'Mỗi ngày tự sinh một chiến lược thử nghiệm từ dữ liệu, cho thi trên token mới, loại cái kém hơn mua bừa. Tối đa 10 cái cùng lúc.',
    'Đòi bằng chứng cao hơn trước khi đổi luật, vì thử càng nhiều càng dễ gặp kết quả nhờ may.',
    'Lưu dấu hiệu lúc mua của lệnh dài hạn để học điểm vào.' ] },
  { ban: B18, ngay: '2026-12-28', dau: 'aa6f2051da6d', muc: [
    '30 chiến lược chạy cùng lúc: 20 trong ngày và 10 dài hạn, mỗi nhóm có mốc so sánh riêng.',
    'Kiểm định bảy điều kiện cho từng chiến lược, để sau một tháng biết kết quả nào đáng tin và kết quả nào nhờ may.',
    'Tải được toàn bộ lệnh thi đấu dạng CSV. Đường giá được giữ 60 ngày thay vì 22 ngày.' ] },
  { ban: B17, ngay: '2026-12-28', dau: '5d670a8aee56', muc: [
    'Quỹ chia ba ngăn: ngày, tuần, tháng. Mỗi ngăn có vốn, mục tiêu và luật bán riêng.',
    'Lấy ngắn nuôi dài: lãi ròng mới của ngăn ngày tự chuyển một phần sang ngăn tuần và tháng.',
    'Theo dấu dài hạn: tìm token đã sống qua ngày đầu, chấm điểm năm dấu hiệu và chỉ mua sau khi quan sát đủ lâu.',
    'Quỹ chạy liên tục. Chu kỳ 15 ngày chỉ để đo mục tiêu, không bán hết khi hết kỳ.',
    'Sau hai lần chốt lời, phần còn lại được giữ và chịu giảm sâu hơn để chờ x lớn.',
    'Ngăn lỗ quá 20% trong 24 giờ thì tạm ngừng mua.' ] },
  { ban: B16, ngay: '2026-12-28', dau: 'd3ef2dd188fb', muc: [
    'Đấu chiến lược: tám cách mua bán chạy song song trên token thật, có mốc mua ngẫu nhiên để biết cách nào thật sự hơn may rủi.',
    'Quỹ chính tự đổi sang chiến lược thắng khi có đủ lệnh và khác biệt rõ.',
    'Mọi token được xét đều qua thẩm định hợp đồng, không chỉ token đạt bộ lọc.',
    'Lệnh không tăng được bán sau 12 giờ thay vì 48 giờ để vốn không bị kẹt; lệnh đã lên x2 thì được giữ tiếp.',
    'Chấm AI theo điểm cao hay thấp, vì AI khuyên bỏ gần hết.',
    'Mã nguồn nằm trên GitHub; website tự cập nhật sau mỗi lần đẩy mã.' ] },
  { ban: B15, ngay: '2026-12-28', dau: '417981ec21d3', muc: [
    'Trang Điều khiển: khởi động lại và nạp mã mới, tạm dừng, tắt ứng dụng, cập nhật website, xem nhật ký bằng nút bấm.',
    'Ứng dụng báo khi có mã mới và thử mã trước khi khởi động lại.',
    'Mở bằng biểu tượng Meme Radar, không còn cửa sổ lệnh.' ] },
  { ban: B14, ngay: '2026-12-27', dau: '4752f5a9605c', muc: [
    'Bảy tác tử cho quỹ ảo: săn token, thẩm định rủi ro, nghiên cứu AI, giao dịch ảo, giám sát, tối ưu, báo cáo. Xem ở tab Tác tử.',
    'Kiểm hợp đồng trước khi mua ảo; token không bán được hoặc bị can thiệp thì bị chặn.',
    'Ý kiến AI được ghi lại và so với kết quả thật, có trần chi phí mỗi ngày.',
    'So tiến độ quỹ với chỉ tiêu và báo cáo mỗi ngày.',
    'Website xem từ xa trên Vercel, có mật khẩu.',
    'Một lệnh để chuyển ứng dụng và dữ liệu lên VPS chạy 24/24.' ] },
  { ban: B13, ngay: '2026-12-27', dau: '4881235f4549', muc: [
    'Thêm trang Quỹ ảo: vốn ảo 1.000 USD mỗi đợt 7 ngày, mua bán trên giấy bằng giá thật, có phí và trượt giá.',
    'Lưu lịch sử tìm: lý do, mục tiêu, thời gian đạt, kết quả cuối, lúc mua và lúc bán ảo.',
    'Theo dõi cả token bị bộ lọc loại, để biết đã bỏ lỡ token x5 nào.',
    'Mỗi ngày tự thử khoảng 300 bộ lọc và chỉ đổi khi bộ mới thắng trên phần dữ liệu chưa dùng để học.',
    'Xuất CSV cho lệnh ảo và lượt tìm.' ] },
  { ban: B12, ngay: '2026-12-27', dau: '5951123b9130', muc: [
    'Thêm nút Dùng cấu hình gợi ý: một lần bấm để đặt ngưỡng, bật sao lưu, tự chạy cùng Windows, chống ngủ và đồng bộ giờ. Có nút quay lại cấu hình trước.',
    'Ba bộ cấu hình có sẵn, kèm số call đã có sẽ còn được báo.',
    'Dán token Telegram hoặc địa chỉ RPC ngay trên trang; ứng dụng kiểm tra rồi mới lưu.',
    'Sao lưu tự động theo chu kỳ.',
    'Bỏ qua thông báo Solana có chữ ký rỗng (toàn số 1). Trước đây chúng được ghi như giao dịch rồi bị thu hồi sau vài phút.' ] },
  { ban: B11, ngay: '2026-12-27', dau: '343fb9c9f126', muc: [
    'Thêm trang Quản trị: việc cần thiết lập, từ điển thông số, giải thích cài đặt, nhãn, cách đọc và nhật ký nâng cấp.',
    'Mỗi thông số hiện giá trị thật gần nhất và tỷ lệ mẫu có dữ liệu.',
    'Thêm tệp khoi-dong.cmd để mở ứng dụng bằng cách bấm đúp.',
    'Bài kiểm tra tự động báo lỗi khi có thông số hoặc tính năng mới mà chưa có giải thích.' ] },
  { ban: V1, ngay: '2026-12-27', dau: 'd3ef2dd188fb', muc: ['Bản đầu tiên: thu thập Solana, BSC và Base; call với mốc x giá, x vốn hóa; xếp hạng, nghiên cứu, Telegram, CSV, sao lưu.'] },
];

const leaves = (o: Row, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, `${p}${k}.`) : [p + k]));
const at = (o: Row, p: string): unknown => p.split('.').reduce<any>((x, k) => x?.[k], o);
/** Chú giải của một cài đặt: lấy đúng khóa, hoặc khóa cha khi các khóa con chỉ khác nhau ở tên mạng hay tên bảng. */
export const noteOf = (p: string): string | undefined => NOTES[p] ?? (p.split('.').length > 2 ? NOTES[p.split('.').slice(0, 2).join('.')] ?? NOTES[`${p.split('.')[0]}.*.${p.split('.').at(-1)}`] : undefined);

export const cotDb = (db: DB): string[] => db.all("SELECT m.name b, c.name c FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' ORDER BY 1, c.cid").map(x => `${x.b}.${x.c}`);
export function dauVanTay(db: DB): string {
  const nguon = [...cotDb(db), ...leaves(DEFAULTS), ...TINH_NANG.map(x => `${x.loai}:${x.ma}`), ...NHAN.flatMap(g => g.muc.map(m => `${g.ma}:${m[0]}`)), ...Object.keys(COT_CSV)];
  return createHash('sha256').update(nguon.sort().join('\n')).digest('hex').slice(0, 12);
}
/** Mục có thật trong ứng dụng nhưng chưa có lời giải thích. */
export function chuaGiaiThich(db: DB): string[] {
  const co = new Set(THONG_SO.flatMap(x => x.cot)), nen = TINH_NANG.filter(x => x.loai === 'nen').map(x => x.ma), nhan = (g: string) => new Set(NHAN.find(x => x.ma === g)!.muc.map(m => m[0]));
  const loai = (sql: string, g: string) => { const s = nhan(g); return db.all(sql).map(x => x.v as string).filter(v => !s.has(v)).map(v => `${NHAN.find(x => x.ma === g)!.nhom}: ${v}`); };
  return [
    ...cotDb(db).filter(c => !co.has(c)).map(c => `Thông số: ${c}`), ...leaves(DEFAULTS).filter(k => !noteOf(k)).map(k => `Cài đặt: ${k}`),
    ...db.all('SELECT source v FROM source_status').map(x => x.v as string).filter(v => !v.startsWith('mau-') && !nen.some(m => v === m || v.startsWith(`${m}:`))).map(v => `Nguồn: ${v}`),
    ...loai('SELECT DISTINCT kind v FROM call_flags', 'co'), ...loai('SELECT DISTINCT type v FROM chain_events', 'su_kien'), ...loai('SELECT DISTINCT state v FROM source_status', 'nguon'),
  ];
}

type ViecCanLam = { ma: string; ten: string; muc: 'ok' | 'can' | 'nen' | 'tuy'; hien: string; loi: string; cach: string[]; lenh?: string; nhanh?: string; nut?: [viec: string, ten: string][]; form?: 'telegram' | 'rpc' | 'bo' | 'ai' };
const co = (v: string | undefined) => !!v?.trim();
function thietLap(db: DB, cfg: Config, now: number, ngu: number | null): ViecCanLam[] {
  const hb = Number(db.setting('collector_heartbeat') ?? 0), chay = Date.now() - hb < 30000, lech = Math.round(Number(db.setting('clock_offset') ?? 0) / 1000);
  const loi = db.all("SELECT source, failures, last_ok_at FROM source_status WHERE state='loi' AND failures>=3"), smoke = db.get('SELECT max(at) a, sum(ok) d, count(*) n FROM smoke WHERE id IN (SELECT max(id) FROM smoke GROUP BY adapter)')!;
  const bk = cacBan().map(x => x.luc), startup = thuMucStartup(), auto = !!process.env.APPDATA && existsSync(startup) && readdirSync(startup).some(x => /khoi-dong|meme radar/i.test(x));
  let trong = NaN; try { const f = statfsSync(DATA); trong = (f.bavail * f.bsize) / 1e9; } catch { /* không đọc được ổ đĩa */ }
  const size = ['', '-wal'].reduce((s, x) => s + (existsSync(db.file + x) ? statSync(db.file + x).size : 0), 0) / 1e9, gb = (v: number) => `${v.toLocaleString('vi-VN', { maximumFractionDigits: v < 1 ? 3 : 1 })} GB`;
  const tg = co(process.env.TELEGRAM_BOT_TOKEN) && co(process.env.TELEGRAM_CHAT_ID), daChon = !!db.setting('bo_cau_hinh') || JSON.stringify(cfg.phat_hien) !== JSON.stringify(DEFAULTS.phat_hien), ngay = (a: number) => Math.floor((now - a) / DAY), rpc = co(process.env.SOLANA_RPC_URL);
  return [
    { ma: 'thu_thap', ten: 'Bộ thu thập', muc: chay ? 'ok' : 'can', hien: chay ? 'Đang chạy' : 'Không chạy', loi: 'Không chạy thì không có dữ liệu mới, và khoảng đó bị tính là thiếu.', cach: ['Mở trang Điều khiển, bấm Chạy tiếp hoặc Khởi động lại.', 'Nếu ứng dụng đã tắt, bấm đúp biểu tượng Meme Radar hoặc tệp khoi-dong.cmd.'] },
    { ma: 'nguon', ten: 'Nguồn dữ liệu', muc: loi.length ? 'can' : 'ok', hien: loi.length ? `${loi.map(x => x.source).join(', ')} đang lỗi nhiều lần liên tiếp` : 'Không nguồn nào lỗi kéo dài', loi: 'Lỗi mạng lẻ như EAI_AGAIN hoặc timeout sẽ tự được thử lại.', cach: ['Mở trang Nguồn để xem lỗi cụ thể.', 'Kiểm tra mạng, rồi chạy lệnh thử nguồn.'], lenh: 'npm run smoke' },
    { ma: 'dong_ho', ten: 'Đồng hồ Windows', muc: Math.abs(lech) <= 5 ? 'ok' : 'nen', hien: Math.abs(lech) <= 5 ? 'Đúng giờ' : `${lech < 0 ? 'Nhanh' : 'Chậm'} ${Math.abs(lech)} giây; ứng dụng đang tự bù`, loi: 'Giờ đúng giúp thời điểm trong ứng dụng khớp với sàn và explorer.', nhanh: 'Đồng bộ giờ Windows với time.windows.com. Windows sẽ hỏi xác nhận, chọn Yes', nut: [['dong_ho', 'Đồng bộ giờ']], cach: ['Nếu nút không chạy: mở Settings, Time & language, Date & time, bật Set time automatically rồi bấm Sync now.'] },
    { ma: 'telegram', ten: 'Telegram', muc: tg ? 'ok' : 'nen', hien: tg ? 'Đã có token bot và chat ID' : 'Chưa thiết lập, nên chưa gửi tin nào', loi: 'Nhận call, mốc x và cờ rủi ro khi không mở máy trước mặt.', form: 'telegram', nut: tg ? [['tat_telegram', 'Ngắt kết nối']] : [], cach: ['Mở Telegram, nhắn @BotFather, gửi /newbot, đặt tên rồi chép token.', 'Nhắn một tin bất kỳ cho bot vừa tạo.', 'Dán token vào ô bên dưới, bấm Kiểm tra rồi chọn tên của bạn.'] },
    { ma: 'rpc', ten: 'RPC Solana riêng', muc: rpc ? 'ok' : 'nen', hien: rpc ? 'Đang dùng RPC riêng' : 'Đang dùng RPC công khai, hạn mức thấp', loi: 'Ít timeout hơn, và nghe được từng giao dịch của nhiều token hơn.', form: 'rpc', nut: rpc ? [['tat_rpc', 'Dùng lại RPC công khai']] : [], cach: ['Tạo tài khoản ở một nhà cung cấp RPC Solana và chép địa chỉ HTTPS (mainnet).', `Dán vào ô bên dưới. Khi lưu, số token được nghe từng giao dịch tăng lên 25 (hiện là ${cfg.vi.so_pool_nghe_truc_tiep}).`] },
    { ma: 'ai', ten: 'AI nghiên cứu', muc: co(process.env.AI_API_KEY) ? 'ok' : 'tuy', hien: co(process.env.AI_API_KEY) ? `Đang dùng ${process.env.AI_MODEL || 'mô hình mặc định'}, trần ${cfg.tac_tu.ngan_sach_usd_ngay} USD mỗi ngày` : 'Chưa có khóa, tác tử nghiên cứu đang nghỉ', loi: 'Thêm một ý kiến độc lập cho token đạt bộ lọc.', form: 'ai', nut: co(process.env.AI_API_KEY) ? [['tat_ai', 'Xóa khóa AI']] : [], cach: ['Tạo khóa ở nhà cung cấp AI kiểu OpenAI, ví dụ DeepSeek, và nạp số tiền nhỏ.', 'Dán khóa vào ô rồi bấm Kiểm tra và lưu.'] },
    { ma: 'online', ten: 'Website online', muc: co(process.env.ONLINE_URL) ? 'ok' : 'tuy', hien: co(process.env.ONLINE_URL) ? process.env.ONLINE_URL! : 'Chưa đưa lên Vercel', loi: 'Xem quỹ ảo từ điện thoại ở bất kỳ đâu, có mật khẩu.', cach: ['Chạy npm.cmd run len-online trong thư mục dự án và làm theo từng bước. Chỉ cần làm một lần.', 'Mở trang Điều khiển để khởi động lại, chép mật khẩu xem và cập nhật website về sau.'] },
    { ma: 'tu_chay', ten: 'Tự chạy cùng Windows', muc: auto ? 'ok' : 'nen', hien: auto ? 'Đã có lối tắt trong Startup' : 'Chưa thấy lối tắt trong Startup', loi: 'Máy khởi động lại thì ứng dụng tự chạy tiếp, giảm khoảng thiếu dữ liệu.', nhanh: 'Tạo lối tắt trong Startup để ứng dụng tự chạy khi đăng nhập Windows', nut: [auto ? ['tat_tu_chay', 'Tắt tự chạy'] : ['tu_chay', 'Bật tự chạy']], cach: [] },
    ...(ngu === null ? [] : [{ ma: 'ngu', ten: 'Chế độ ngủ khi cắm điện', muc: ngu ? 'nen' as const : 'ok' as const, hien: ngu ? `Máy ngủ sau ${Math.round(ngu / 60)} phút` : 'Máy không tự ngủ', loi: 'Máy ngủ thì ứng dụng ngừng thu thập.', nhanh: 'Đặt máy không tự ngủ khi cắm điện', nut: (ngu ? [['khong_ngu', 'Không cho ngủ khi cắm điện']] : Number(db.setting('ngu_truoc') ?? 0) ? [['tra_ngu', 'Trả lại cài đặt cũ']] : []) as [string, string][], cach: [] }]),
    { ma: 'sao_luu', ten: 'Sao lưu', muc: bk[0] && now - bk[0] < 7 * DAY && cfg.sao_luu.tu_dong ? 'ok' : 'nen', hien: bk[0] ? `Bản gần nhất ${ngay(bk[0]) < 1 ? 'trong 24 giờ qua' : `${ngay(bk[0])} ngày trước`}, có ${bk.length} bản${cfg.sao_luu.tu_dong ? ', tự động đang bật' : ', tự động đang tắt'}` : 'Chưa có bản nào', loi: 'Giữ lại lịch sử call nếu ổ đĩa hỏng. Lịch sử này không lấy lại được từ nguồn.', nhanh: `Sao lưu ngay, rồi tự sao lưu mỗi ${cfg.sao_luu.moi_gio} giờ và giữ ${cfg.sao_luu.giu_ban} bản tự động`, nut: cfg.sao_luu.tu_dong && bk[0] ? [] : [['sao_luu', 'Sao lưu và bật tự động']], cach: ['Mỗi tuần chép thư mục data/backups sang ổ khác.'] },
    { ma: 'o_dia', ten: 'Dung lượng ổ đĩa', muc: trong < 5 ? 'can' : 'ok', hien: `Dữ liệu ${gb(size)}${Number.isNaN(trong) ? '' : `, ổ còn trống ${gb(trong)}`}`, loi: 'Hết chỗ thì ứng dụng ngừng ghi.', cach: ['Dọn ổ đĩa, hoặc giảm theo_doi.giu_du_lieu_tho_ngay ở trang Cấu hình.'] },
    { ma: 'nguong', ten: 'Ngưỡng tạo call', muc: daChon ? 'ok' : 'nen', hien: daChon ? 'Đã chọn' : 'Đang dùng giá trị khởi đầu', loi: 'Quyết định token nào được báo. Quá lỏng thì nhiều tin, quá chặt thì sót.', nhanh: 'Đặt ngưỡng tạo call theo bộ Cân bằng', form: 'bo', nut: db.setting('cau_hinh_truoc') ? [['hoan_tac', 'Quay lại cấu hình trước']] : [], cach: ['Sau khoảng 7 ngày có dữ liệu, mở Nghiên cứu để so nhóm đạt và không đạt rồi chỉnh lại. Call cũ giữ nguyên.'] },
    { ma: 'thu_nguon', ten: 'Thử nguồn trực tiếp', muc: smoke.a && now - smoke.a < 30 * DAY ? 'ok' : 'tuy', hien: smoke.a ? `${smoke.d}/${smoke.n} phép thử đạt ở lần gần nhất` : 'Chưa thử lần nào', loi: 'Phát hiện sớm khi nguồn đổi cấu trúc dữ liệu. Telegram không đạt nếu chưa thiết lập.', cach: ['Chạy lệnh mỗi tháng, hoặc khi thấy số liệu lạ.'], lenh: 'npm run smoke' },
  ];
}

/** Giá trị thật gần nhất và tỷ lệ mẫu có dữ liệu, để người đọc thấy ngay thông số trông ra sao. */
function viDu(db: DB): Record<string, { gia_tri: string | null; phu: number | null; mau: number }> {
  const out: Record<string, { gia_tri: string | null; phu: number | null; mau: number }> = {};
  for (const [b, cs] of Object.entries(Object.groupBy(cotDb(db), c => c.split('.')[0]!))) {
    if (b === 'settings' || b === 'checkpoints') continue;
    const rows = db.all(`SELECT * FROM "${b}" ORDER BY rowid DESC LIMIT 1000`);
    for (const k of cs!) { const c = k.split('.')[1]!, r = rows.filter(x => x[c] !== null && x[c] !== ''); out[k] = { gia_tri: r.length ? String(r[0]![c]).slice(0, 140) : null, phu: rows.length ? r.length / rows.length : null, mau: rows.length }; }
  }
  return out;
}

export function quanTri(db: DB, cfg: Config, now: number, ngu: number | null = null): Row {
  return {
    ban: BAN, thiet_lap: thietLap(db, cfg, now, ngu), bo: boCauHinh(db, cfg), thong_so: THONG_SO, vi_du: viDu(db), csv: COT_CSV, nhan: NHAN, tinh_nang: TINH_NANG, cach_doc: CACH_DOC, thu_muc: ROOT,
    cai_dat: leaves(DEFAULTS).map(k => ({ k, nhom: k.split('.')[0], nay: at(cfg, k), goc: at(DEFAULTS, k), nghia: noteOf(k) ?? null })),
    nang_cap: NANG_CAP.map(({ dau, ...x }) => ({ ...x, moi: [...THONG_SO.filter(s => s.tu === x.ban).map(s => s.ten), ...TINH_NANG.filter(s => s.tu === x.ban).map(s => s.ten)] })), thieu: chuaGiaiThich(db),
  };
}
