# Meme Radar cá nhân

Công cụ chỉ đọc, chạy trên máy bạn, để theo dõi token meme mới trên Solana, BNB Chain và Base. Mỗi cảnh báo gốc (call) giữ nguyên giá và vốn hóa lúc báo, rồi được theo dõi x_giá, x_vốn_hóa, sụt giảm và thanh khoản trong 24 giờ, 7 ngày và 30 ngày.

Ứng dụng không cần ví, seed phrase hay quyền đặt lệnh. Hệ số trong ứng dụng mô tả dữ liệu quan sát được, không phải lời khuyên mua bán.

## Khởi động nhanh

Cần Node.js 24 trở lên (đã thử với 26.13).

```powershell
npm install
npm start
```

Mở http://127.0.0.1:8877. Nút **Dữ liệu mẫu** ở góc phải mở bộ dữ liệu tổng hợp, nằm trong tệp riêng `data/demo.db`. Dừng bằng Ctrl+C. Chỉ chạy một bản mỗi lúc; bản thứ hai sẽ tự thoát.

Cách dùng hằng ngày: bấm đúp biểu tượng **Meme Radar** ngoài màn hình (hoặc `khoi-dong.cmd`). Ứng dụng chạy ngầm và mở trang **Điều khiển**, nơi có nút khởi động lại để nạp mã mới, tạm dừng, tắt, sao lưu, cập nhật website và xem nhật ký. Nhật ký cũng nằm ở `data/nhat-ky.log`. Nếu PowerShell chặn `npm`, gõ `npm.cmd`.

Lần đầu dùng, mở **Quản trị** và bấm **Dùng cấu hình gợi ý**. Nút này đặt ngưỡng tạo call, bật sao lưu tự động, cho ứng dụng tự chạy cùng Windows và đồng bộ giờ; bỏ chọn việc bạn không muốn.

Đang ở xa máy thì mở **Quản trị** trên website để nhập khóa AI, Telegram, RPC hoặc đổi mật khẩu website. Khóa được mã hóa trên trình duyệt và chỉ máy chạy ứng dụng mở được. Không ghi khóa hay mật khẩu vào `.env.example`, vì tệp này nằm trên GitHub.

Trang **Day Trade và Scalping** có bốn quỹ ảo giao dịch coin lớn trên giá Binance Futures theo phương pháp SMC (cấu trúc thị trường, quét thanh khoản, FVG, khối lệnh). Dữ liệu giá là công khai, không cần khóa API. Ba mươi bộ luật chạy song song ở `src/smc.ts` và `src/day-trade.ts`; tín hiệu chỉ dùng nến đã đóng.

Trang **BTC Day Trading** mua và bán khống BTC ảo trong ngày trên giá công khai của Aster, sàn hợp đồng chạy trên BNB Chain. Sáu mức đòn bẩy từ 20x đến 200x chạy song song, mỗi mức nạp lại 1.000 USD ảo mỗi ngày, đóng hết lệnh trước nửa đêm rồi rút. Mỗi mức có 12 cách vào nhân 13 cách thoát, kèm kết quả thử trên 2 năm nến. Không có lệnh thật.

Trang **Quản trị** cho biết còn việc gì cần thiết lập, giải thích mọi thông số, cài đặt, nhãn, tính năng, và ghi lại từng lần nâng cấp.

Không cần API key nào để chạy. Nếu muốn dùng RPC riêng hoặc Telegram, chép `.env.example` thành `.env` rồi điền.

## Lệnh

| Việc | Lệnh |
|---|---|
| Chạy thật: web và bộ thu thập | `npm start` |
| Chỉ xem dữ liệu mẫu, không gọi mạng | `npm run demo` |
| Nạp lại dữ liệu mẫu | `npm run seed-demo` |
| Phát lại tệp sự kiện | `npm run replay -- --file fixtures/luong-dau-tien.jsonl` |
| Lấy nến ngày của một token | `npm run backfill -- --token ĐỊA_CHỈ --mang solana` |
| Đọc giao dịch đầu tiên từ chuỗi (Solana) | `npm run backfill -- --token ĐỊA_CHỈ --nguon chuoi` |
| Nhập nến CSV | `npm run cli -- nhap-nen --pool ĐỊA_CHỈ --file nen.csv --don-vi USD` |
| Tạo call mô phỏng tại T | `npm run cli -- mo-phong --token ĐỊA_CHỈ --luc 2026-12-27T10:00:00Z` |
| Thử trực tiếp từng nguồn | `npm run smoke` |
| Chạy test | `npm test` |
| Tối ưu lại bộ lọc quỹ ảo hôm nay | `npm run toi-uu` |
| Kiểm tra kiểu | `npm run typecheck` |
| Sao lưu | `npm run backup` |
| Khôi phục (dừng ứng dụng trước) | `npm run restore -- --thu-muc data/backups/TÊN_BẢN_SAO` |

Khôi phục luôn giữ lại cơ sở dữ liệu và cấu hình đang có dưới tên `...truoc-khoi-phuc...`. Bản sao lưu không chứa `.env`.

CSV nến cần các cột `time,open,high,low,close,volume`. `time` là ngày `YYYY-MM-DD` theo UTC, ISO 8601 có múi giờ, hoặc epoch.

## Tính năng, nguồn và cách xác minh

| Tính năng | Nguồn | Màn hình hoặc lệnh | Cách xác minh |
|---|---|---|---|
| Token Pump.fun vừa tạo, swap đầu | Log chương trình Pump qua RPC Solana | Theo dõi; trang token, mục Sự kiện on-chain | Mở chữ ký giao dịch trên Solscan; `npm run smoke -- --chi pumpfun` |
| Chuyển sang PumpSwap | Sự kiện `CompletePumpAmmMigrationEvent` | Trang token, mục Pool | Pool đã xác minh có kèm giao dịch; pool chưa có bằng chứng ghi "Chờ xác minh pool" |
| Pool Raydium CPMM | Lệnh `initialize*` của chương trình CPMM | Lọc Sàn = raydium-cpmm | `npm run smoke -- --chi cpmm` |
| Pool Raydium CLMM | GeckoTerminal, kiểm tra chủ sở hữu tài khoản trên chuỗi | Trang Nguồn ghi "Độ phủ một phần" | `npm run smoke -- --chi clmm` |
| Giá, vốn hóa, FDV, thanh khoản, volume | DEX Screener | Trang token | Bấm liên kết pool |
| Four.meme, Flap, Clanker, Pump.fun theo giai đoạn | Binance Web3 Meme Rush | Theo dõi, chọn giai đoạn | Trang token, mục "Nguồn đã thấy token" |
| Chủ đề | Binance Web3 Topic Rush (Solana, BSC) | Chủ đề | Mỗi ảnh chụp có thời điểm |
| Call, mốc x, sụt giảm | Tính từ quan sát đã lưu | Cảnh báo; trang token | Xuất CSV call, mốc, quan sát |
| Ví dev, cá voi, phí | Giao dịch Solana và số dư ví | Trang token, mục Sự kiện on-chain | Chữ ký giao dịch |
| Xếp hạng theo nến ngày | GeckoTerminal hoặc CSV | Xếp hạng | Cột đóng góp; mã phiên bản trọng số |
| So nhóm đạt và không đạt | Call đã lưu | Nghiên cứu | Danh sách bản ghi ở cuối trang |
| Thiết lập, từ điển thông số, nhật ký nâng cấp | `src/guide.ts` và trạng thái thật của ứng dụng | Quản trị | `npm test` báo lỗi nếu có thông số hoặc tính năng chưa được giải thích |
| Telegram | Bot API | Trang Nguồn, hàng đợi tin | `/trangthai` trong chat của bạn |

## Quỹ ảo và bộ lọc token tiềm năng

Trang Quỹ ảo mua bán trên giấy bằng giá thật. Ứng dụng không có ví và không gửi lệnh nào.

- **Tìm:** mỗi token mới có thanh khoản từ 5.000 USD, vốn hóa từ 5.000 USD, từ 20 holder và dưới 24 giờ tuổi được chấm theo bộ lọc đang dùng. Token bị loại cũng được theo dõi 7 ngày để biết bộ lọc đã bỏ lỡ gì.
- **Ba ngăn vốn:** ngày 50%, tuần 30%, tháng 20%. Lãi ròng mới của ngăn ngày chuyển 30% sang tuần và 20% sang tháng; lãi ngăn tuần chuyển 30% sang tháng. Quỹ chạy liên tục, chu kỳ 15 ngày chỉ để đo.
- **Lúc vào lệnh:** ngăn ngày không mua lúc vừa tìm thấy. Quỹ chờ ít nhất 2 giờ, thanh khoản còn từ 40.000 USD, giá tạo đáy cao hơn rồi phá đỉnh gần nhất mới mua, cắt lỗ dưới đáy đó. Điểm cắt lỗ càng xa thì mua càng ít, và bán hết khi thanh khoản tụt quá 30%. Lệnh đóng hết trong ngày. Tắt bằng `quy_ao.vao_smc`.
- **Sổ SMC trong ngày:** mỗi bộ SMC bắt đầu mỗi ngày với 1.000 USD ảo, mỗi lệnh 50 USD, không ngừng khi lỗ. Tab SMC trong ngày thống kê theo ngày, tuần và tháng, vẽ đường giá từng lệnh, và chọn bộ cho ngăn ngày. Giá được đo tiếp 7 ngày sau khi mua để so việc cắt lỗ, chốt lời với việc gồng tiếp.
- **Mua:** ngăn ngày 8% giá trị ngăn mỗi lệnh, tối đa 12 lệnh cùng lúc và 3 lệnh mỗi giờ. Ngăn tuần và tháng 10% mỗi lệnh, tối đa 10 lệnh, chỉ mua sau khi quan sát đủ lâu. Không lệnh nào quá 2% thanh khoản của pool.
- **Bán:** ngăn ngày chốt 50% ở x2, 30% ở x3, bán sau 12 giờ nếu chưa chốt lần nào. Ngăn tuần chốt ở x2 và x5, chờ tối đa 14 ngày. Ngăn tháng chốt ở x3 và x10, chờ tối đa 30 ngày. Sau hai lần chốt, phần còn lại được giữ tới khi giảm sâu từ đỉnh. Pool còn dưới 1.000 USD thì bán hết theo số tiền thật sự rút được.
- **Chi phí:** 1% phí và 1% trượt giá mỗi chiều, cộng phần trượt theo độ sâu pool.
- **Mức chốt là điểm khởi đầu:** mỗi ngày hệ thống dò lại mức chốt, cắt lỗ và thời gian giữ cho cả ba ngăn, đồng thời sinh một chiến lược thử nghiệm mới để thi trên token mới. Các con số ở trên tự đổi khi có bằng chứng.
- **Tối ưu:** mỗi ngày thử khoảng 300 bộ lọc trên 70% dữ liệu cũ, rồi kiểm chứng bộ tốt nhất trên 30% dữ liệu mới hơn. Chỉ đổi khi lãi trung bình mỗi lệnh hơn rõ so với dao động ngẫu nhiên. Cần ít nhất 200 lượt tìm đã theo dõi đủ 24 giờ. Cỡ lệnh và số lệnh không tự tăng.

Mục tiêu 10 token x5 và vốn x5 mỗi chu kỳ là mức để đo, không phải kết quả được bảo đảm. Kết quả trên giấy thường tốt hơn thật: không tính lệnh thất bại, bot chen lệnh, thuế token hay token chặn bán.

## Cách hiểu số liệu

- **Call** được tạo khi token vượt mọi điều kiện trong nhóm `phat_hien` lần đầu. Đổi điều kiện tạo phiên bản chiến lược mới và không sửa call cũ. SQLite chặn việc sửa baseline.
- **x_giá** và **x_vốn_hóa** tính riêng. x_vốn_hóa chỉ so cùng định nghĩa vốn hóa của cùng nguồn. FDV nằm ở cột riêng và không kích hoạt mốc vốn hóa.
- **Chờ xác minh**: mốc đã thấy nhưng pool quá mỏng, dữ liệu trễ, giá lệch giữa pool, giá nhảy bất thường, hoặc cung suy ra đã đổi.
- **Thiếu dữ liệu** khác **Không đạt**. Chỉ kết luận không đạt khi cửa sổ đã kết thúc và độ phủ mẫu đạt mức cấu hình (mặc định 70%).
- **Đã bán** chỉ dùng khi có giao dịch swap của ví dev. Chuyển token và số dư giảm chưa rõ lý do có nhãn riêng.
- Lưu trữ theo UTC, hiển thị theo `Asia/Bangkok`. CSV có cả hai cột giờ.
- Nếu đồng hồ máy lệch, ứng dụng tự bù theo giờ máy chủ của các nguồn và báo ở trang Nguồn.

## Cấu hình

Sửa ở trang **Cấu hình** hoặc trong `config/cau-hinh.jsonc` (tạo ở lần chạy đầu, có chú giải). Bộ thu thập tự nạp lại trong vài giây.

Các ngưỡng **phụ thuộc mạng**, nên hiệu chỉnh theo dữ liệu bạn thu được: `phat_hien.thanh_khoan_toi_thieu`, `chat_luong.thanh_khoan_xac_nhan`, `vi.ca_voi_usd`. Giá trị mặc định là điểm khởi đầu do tôi chọn, chưa được chứng minh là tối ưu.

## Telegram

1. Tạo bot với @BotFather và nhắn một tin cho bot.
2. Mở **Quản trị**, tab Thiết lập, dán token và chọn tên của bạn. Ứng dụng gửi tin thử, lưu vào `.env` rồi tự nạp lại. Cũng có thể tự điền `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID` vào `.env` rồi khởi động lại.
3. Lệnh: `/trangthai`, `/xephang`, `/theodoi`, `/bat nhóm`, `/tat nhóm`, `/ittin`.

Tin có thể đã tới nơi nhưng mất phản hồi được giữ ở trạng thái **không xác định**, không tự gửi lại. Bạn chọn gửi lại hoặc bỏ qua ở trang Nguồn.

## Khi nâng cấp tính năng hoặc thêm thông số

Trang Quản trị lấy nội dung từ `src/guide.ts`; giải thích cài đặt nằm ở `NOTES` trong `src/config.ts`.

1. Thêm giải thích cho cột, cài đặt, trang, lệnh, nguồn hoặc nhãn mới, đặt `tu` là số bản mới.
2. Thêm một mục lên đầu `NANG_CAP` và tăng `version` trong `package.json`.
3. Chạy `npm test`. Thiếu bước nào, test sẽ nêu đúng mục còn thiếu.

## Hạn chế

- **RPC công khai của Solana** giới hạn tần suất. Ứng dụng nghe các tài khoản ít lưu lượng của Pump.fun thay vì cả chương trình, và chỉ nghe từng giao dịch của tối đa 8 token đang có call. Token khác lấy giá theo chu kỳ, nên có thể sót đỉnh ngắn giữa hai mẫu. RPC riêng cho phép tăng `vi.so_pool_nghe_truc_tiep`.
- Sau khi mất kết nối, mỗi luồng bù tối đa 300 giao dịch. Phần vượt được ghi vào Khoảng dữ liệu thiếu.
- **Raydium CPMM** đọc theo tài khoản nhận phí tạo pool. Pool tạo bằng đường không trả phí này có thể bị sót. **CLMM** chỉ có độ phủ một phần.
- **BSC và Base** chỉ có dữ liệu danh sách và giá, chưa đọc sự kiện trên chuỗi. Vì vậy hai mạng này không có bằng chứng giao dịch, cá voi hay cờ bán của ví dev.
- **Meme Rush** trả tối đa 100 dòng mỗi danh sách và không có trang kế tiếp. API này không cần khóa, và có thể đổi mà không báo trước.
- Chưa nguồn nào trả **số người mua**. Bộ lọc này để sẵn; hiện dùng số lệnh mua.
- Phần lớn token quá trẻ để có 8 nến ngày, nên bảng xếp hạng thật sẽ trống trong những ngày đầu.
- Dữ liệu thô của token chưa từng có call và không được theo dõi bị xóa sau 3 ngày (`theo_doi.giu_du_lieu_tho_ngay`). Trong lần chạy thử vài phút, tệp dữ liệu tăng khoảng 0,45 MB mỗi phút, tức khoảng 0,6 GB mỗi ngày, nên hãy chừa vài GB trống. Token, pool và mọi dữ liệu của call được giữ.
- Khi máy tắt hoặc ngủ, không có mẫu mới. Khoảng đó tính vào phần thiếu dữ liệu.

## Nguồn gốc và giấy phép

Mã trong thư mục này được viết mới cho dự án. Không sao chép, dịch hay cài mã từ `nirholas/pump-fun-sdk` hoặc các repo tham khảo khác.

- Bố cục sự kiện Pump.fun và PumpSwap: IDL công khai tại [pump-fun/pump-public-docs](https://github.com/pump-fun/pump-public-docs).
- Mã chương trình Raydium: [docs.raydium.io](https://docs.raydium.io/).
- API: [DEX Screener](https://docs.dexscreener.com/api/reference), [GeckoTerminal](https://apiguide.geckoterminal.com/), Binance Web3, [Solana RPC](https://solana.com/docs/rpc), [Telegram Bot API](https://core.telegram.org/bots/api).
- Thư viện: `decimal.js` (MIT). Khi phát triển: `typescript` (Apache-2.0), `@types/node` (MIT).
- `fixtures/giao-dich/` là bản rút gọn của bốn giao dịch công khai trên Solana, dùng để kiểm tra bộ đọc sự kiện.

## Tác tử và website online

Tab Tác tử trong trang Quỹ ảo cho thấy bảy tác tử, nhật ký, chi phí AI và tiến độ so với chỉ tiêu. Mọi lệnh đều là lệnh ảo.

- Thẩm định rủi ro dùng GoPlus, miễn phí, không cần khóa. Khi nguồn này lỗi, quỹ vẫn mua ảo và lượt tìm ghi là chưa có kết quả thẩm định.
- Nghiên cứu AI cần khóa kiểu OpenAI, thêm ở Quản trị, tab Thiết lập. Trần chi phí mỗi ngày là `tac_tu.ngan_sach_usd_ngay`. AI chỉ cho ý kiến, chưa quyết định lệnh.
- Cập nhật mã: đẩy lên GitHub (`main`), Vercel tự dựng website. Ứng dụng trên máy nạp mã mới bằng nút **Khởi động lại** ở trang Điều khiển.
- Đấu chiến lược: 55 cách mua bán ảo chạy song song (33 trong ngày, 10 dài hạn, 12 săn x100). Mỗi cách phải qua bảy điều kiện kiểm định, gồm đủ 28 ngày dữ liệu, thì kết quả mới đáng tin.
- Website: chạy `npm run len-online`, tự đăng nhập Vercel và tự đồng ý điều khoản. Lệnh này tạo khóa trong `.env`, đưa trang lên và lưu địa chỉ. Sau đó chạy lại `npm start`.

Việc tìm token và mua bán ảo chạy trên máy này. Website chỉ hiển thị bản chụp được gửi mỗi 2 phút, nên máy tắt thì số liệu đứng yên.

## Chạy 24/24 trên VPS

Cần VPS Ubuntu 22.04 trở lên, RAM từ 2 GB, đăng nhập được bằng root. Dán khóa AI ở Quản trị trước, tắt ứng dụng trên máy này rồi chạy:

    npm.cmd run len-vps root@địa-chỉ-VPS

Lệnh gửi mã nguồn, dữ liệu, cấu hình và khóa qua SSH, rồi cài thành dịch vụ `meme-radar` chạy bằng tài khoản riêng. Không mở cổng nào ra ngoài. Chạy lại lệnh để cập nhật: dữ liệu trên VPS được giữ, khóa có giá trị trên máy này thay khóa cũ.

- Xem trang đầy đủ từ máy này: `ssh -L 8878:127.0.0.1:8877 root@địa-chỉ-VPS` rồi mở http://127.0.0.1:8878
- Xem nhật ký trên VPS: `journalctl -u meme-radar -f`
