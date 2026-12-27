# Đặc tả giao cho Claude Code — Bộ theo dõi meme coin cá nhân

**Người dùng:** một người dùng tiếng Việt muốn phát hiện token sớm, biết vì sao token được ưu tiên và kiểm tra sau cảnh báo token đã tăng, giảm hay mất thanh khoản.  
**Sản phẩm bàn giao:** ứng dụng chạy trên máy cá nhân, có bảng theo dõi trên trình duyệt, cảnh báo Telegram tùy chọn và công cụ xem lại lịch sử.  
**Phạm vi:** Solana (Pump.fun, PumpSwap, Raydium), BNB Smart Chain (Four.meme, Flap) và Base (Clanker). Binance Web3 ở đây là nguồn dữ liệu on-chain. Niêm yết Binance Spot là một loại sự kiện khác.

## 1. Yêu cầu thực thi

Claude Code, hãy **tạo và kiểm thử ứng dụng hoàn chỉnh trong workspace hiện tại**. Trước tiên kiểm tra cấu trúc dự án. Nếu đã có ứng dụng tương thích, tích hợp theo quy ước hiện hữu. Nếu thư mục trống, khởi tạo dự án TypeScript với Node.js bản LTS, SQLite và giao diện web cục bộ. Chọn một tiến trình thu thập nền và một giao diện đọc chung cơ sở dữ liệu. Cho người dùng khởi động cả bộ bằng một lệnh. Giao diện, cảnh báo, cấu hình mẫu và hướng dẫn vận hành viết bằng tiếng Việt.

Triển khai theo các lát cắt chạy được ở mục 9. Sau mỗi lát cắt, chạy qua luồng sử dụng thật, sửa lỗi rồi tiếp tục. Khi thiếu key hoặc dịch vụ ngoài chưa truy cập được, hoàn tất phần độc lập, chạy bộ dữ liệu mẫu ngoại tuyến và ghi chính xác phần nào đã kiểm tra với dữ liệu thật. Giữ nguồn mẫu tách biệt trong cơ sở dữ liệu riêng. Phạm vi sản phẩm là **theo dõi thị trường ở chế độ chỉ đọc**. Thông tin cần cấu hình là endpoint dữ liệu và Telegram cá nhân. Hệ thống không cần ví, seed phrase hay quyền đặt lệnh.

## 2. Ba nguồn tham khảo và tính năng cần hợp nhất

Các link dưới đây trỏ đến phiên bản đã đối chiếu ngày **27/12/2026**. Trước khi gọi dịch vụ thật, kiểm tra lại hợp đồng API, hạn mức và các trường đang được cung cấp. Viết bản triển khai của dự án theo đặc tả này, lưu xuất xứ trong README.

| Nguồn | Tính năng phải có trong bộ cá nhân | Chi tiết khi tích hợp |
|---|---|---|
| [nirholas/pump-fun-sdk · channel-bot](https://github.com/nirholas/pump-fun-sdk/tree/b3aacc7a8c6c3e2ad66cb950aef3e6d8cd574f39/channel-bot) | Bật/tắt feed token mới, hoàn tất bonding curve và chuyển sang PumpSwap, giao dịch cá voi, hoạt động ví nhà phát triển và sự kiện nhận/phân phối phí. Đăng thẻ đầu, trả lời đúng thẻ khi vượt mốc, sụt mạnh hoặc ví nhà phát triển giảm số dư. | Tự viết bộ đọc sự kiện và bộ theo dõi. LICENSE gốc ghi mã là sở hữu riêng và yêu cầu sự cho phép bằng văn bản. Dùng mô tả hành vi ở đây và tài liệu giao thức công khai; không sao chép, dịch, đóng gói hoặc cài mã của repo này vào ứng dụng. [LICENSE](https://github.com/nirholas/pump-fun-sdk/blob/b3aacc7a8c6c3e2ad66cb950aef3e6d8cd574f39/LICENSE) · [Tài liệu Pump công khai](https://github.com/pump-fun/pump-public-docs) |
| [binance/binance-skills-hub · Meme Rush](https://github.com/binance/binance-skills-hub/tree/3e13cce63e11233006ebc6f2bbaa3a24fb5a62e3/skills/binance-web3/meme-rush) | Ba danh sách **mới tạo / sắp chuyển sang DEX / đã chuyển**. Lọc tuổi, vốn hóa, thanh khoản, volume, số holder, dòng mua ròng và thuộc tính nhà phát triển khi có. Thêm bảng chủ đề đang nóng kèm token liên quan và dòng tiền. | Meme Rush có Solana, BSC và Base. Topic Rush có Solana và BSC tại bản đối chiếu. Ánh xạ mã mạng của nguồn riêng biệt: Solana `CT_501`, BSC `56`, Base `8453`. Với Meme Rush, ba giá trị `rankType` lần lượt là `10/20/30`. Với danh sách đã chuyển, bộ lọc tuổi của nguồn có thể tính từ lúc chuyển. [Tham số và giới hạn](https://github.com/binance/binance-skills-hub/blob/3e13cce63e11233006ebc6f2bbaa3a24fb5a62e3/skills/binance-web3/meme-rush/references/cli.md) |
| [MaksimYurchanka/pump-monitor](https://github.com/MaksimYurchanka/pump-monitor/tree/4261bf36e5d0ee867dbbf969bccc7a04578e47fb) | Theo dõi pool Raydium, thẻ Telegram có giá/vốn hóa/thanh khoản/volume, mức tăng theo bậc, lịch sử token cùng ví tạo, cấu hình và thống kê vận hành. | Repo dùng tìm kiếm `raydium` của DEX Screener và có đường xử lý dùng FDV khi thiếu vốn hóa. Khắc phục cả hai điểm ở mục 3–4. Dùng SQLite cho bản cá nhân. Nếu tái sử dụng phần mã MIT, giữ thông báo bản quyền và giấy phép tương ứng. [Mã kết nối](https://github.com/MaksimYurchanka/pump-monitor/blob/4261bf36e5d0ee867dbbf969bccc7a04578e47fb/src/services/dexscreener.service.ts) · [LICENSE](https://github.com/MaksimYurchanka/pump-monitor/blob/4261bf36e5d0ee867dbbf969bccc7a04578e47fb/LICENSE) |

## 3. Thu thập và nối đúng token qua các sàn

- **Pump.fun → PumpSwap.** Nhận sự kiện tạo mint, tiến độ bonding curve khi có, giao dịch và sự kiện chuyển sang pool. Gắn bằng chứng gồm chữ ký giao dịch, vị trí sự kiện trong giao dịch và địa chỉ pool. Giữ hai thời điểm riêng cho lúc tạo token và lần swap đầu tiên. Khi nối được pool sau chuyển đổi, tiếp tục theo dõi cùng token. Nếu thông tin chưa khớp, hiển thị “Chờ xác minh pool”.
- **Raydium.** Phát hiện pool mới từ sự kiện tạo pool của các chương trình được hỗ trợ, bắt đầu với CPMM rồi CLMM. Kiểm tra program ID và loại sự kiện theo tài liệu Raydium. Nếu chỉ có nguồn tìm kiếm, hiển thị “Độ phủ một phần”. Dùng DEX Screener để bổ sung cặp, giá, thanh khoản và volume. Xác nhận mạng, DEX, địa chỉ pool và token cơ sở. Với token có nhiều pool, giữ riêng từng pool, chọn pool có thanh khoản đáng tin theo quy tắc xác định và lưu lý do mỗi lần đổi pool tham chiếu. [Raydium](https://docs.raydium.io/) · [DEX Screener](https://docs.dexscreener.com/api/reference)
- **BNB Chain và Base.** Lấy danh sách theo mạng, giao thức và giai đoạn từ Meme Rush. Lưu thời điểm nhìn thấy từng token và giai đoạn. Phân biệt “thấy lần đầu trong feed” với “token vừa được tạo”. Lưu từng ảnh chụp Topic Rush theo thời gian và ghi phạm vi mạng hỗ trợ.
- **Khả năng chạy liên tục.** Lưu checkpoint riêng cho mỗi nguồn. Xử lý phân trang, HTTP 429 với `Retry-After` nếu có, timeout, kết nối lại, sự kiện đến muộn và nguồn bị gián đoạn. Kết nối lại theo checkpoint và xử lý trùng. Theo dõi mức xác nhận của sự kiện on-chain, sửa hoặc thu hồi bản ghi và nhãn liên quan nếu sự kiện bị đảo. Hiển thị thời điểm thành công gần nhất, độ trễ, cửa sổ bị thiếu và lý do.

## 4. Hợp đồng dữ liệu và cách tính x10–x500

| Đối tượng | Quy tắc bắt buộc |
|---|---|
| **Token và pool** | Khóa token là `(chain, mint_or_contract)`; khóa pool là `(chain, pool_address)`. Solana phân biệt chữ hoa/thường. Chuẩn hóa địa chỉ EVM khi so khớp và giữ bản đúng chuẩn để hiển thị. Ticker chỉ dùng tìm kiếm. |
| **Sự kiện và quan sát** | Lưu nguồn, ID/tham chiếu nguồn, token, pool, thời gian sự kiện UTC và thời gian ứng dụng thực sự nhận được. Số liệu có đơn vị và thời điểm gồm giá USD, vốn hóa lưu hành, FDV, thanh khoản USD, volume kèm khung, tỷ giá quy đổi, số giao dịch, holder, mức tập trung và trạng thái nhà phát triển khi có. Trường thiếu là `null` kèm lý do. |
| **Cảnh báo gốc (call)** | Tạo khi token vượt điều kiện lọc đầu tiên của một chiến lược. Lưu ID, phiên bản chiến lược, nguồn/pool, giá và vốn hóa USD tại thời điểm ghi cảnh báo, chất lượng nguồn, thời điểm quyết định, thời điểm gửi Telegram và ID tin nếu có. Baseline của call là bất biến, kể cả khi bot khởi động lại hoặc token đổi pool. Dùng SQLite transaction để ghi call và hàng đợi thông báo cùng lúc. |
| **Hai hệ số độc lập** | `x_giá = giá_USD_quan_sát / giá_USD_lúc_call`. `x_vốn_hóa = vốn_hóa_lưu_hành_USD_quan_sát / vốn_hóa_lưu_hành_USD_lúc_call`. Hiển thị cả hai nếu đủ dữ liệu. Chỉ so cùng định nghĩa, có thời điểm và mẫu số dương. FDV lưu cột riêng. Có FDV mà thiếu vốn hóa thì để trống `x_vốn_hóa`, vẫn tính `x_giá` nếu đủ. Kiểm tra đổi cung, decimals, redenomination và sai lệch giữa các pool trước khi công nhận mốc. |
| **Mốc theo dõi** | Mặc định bật **x2, x5, x10, x25, x50, x100, x200, x500**. Cho chỉnh danh sách, thêm các bậc sớm x1,1–x1,75 hoặc x20, x30, x75. Lưu mọi mốc vượt và thời điểm lần đầu quan sát theo từng call và từng loại hệ số. Một lần quét từ x8 lên x55 chỉ gửi một tin cho mốc cao nhất của mỗi loại hệ số bật gửi. Dao động qua lại một mốc không tạo thông báo lặp. |
| **Sụt giảm và chất lượng** | Tách % giảm từ lúc call và % giảm từ đỉnh sau call. Mức giảm từ đỉnh dùng `giá_hiện_tại / đỉnh_giá_sau_call − 1` hoặc chuỗi vốn hóa cùng loại. Gắn cờ rút thanh khoản, nguồn cũ, nến bất thường hoặc giá ở pool quá mỏng. Mốc chưa đủ bằng chứng nằm riêng ở trạng thái “Chờ xác minh”. |
| **Theo dõi dài hơn 24h** | Theo dõi từng call ở các cửa sổ 24 giờ, 7 ngày và 30 ngày. Tần suất lấy mẫu cấu hình theo tuổi và hạn mức nguồn. Lưu đỉnh quan sát, đáy, thời gian tới từng mốc, độ phủ mẫu và thời điểm kết thúc. Gửi nhắc theo cài đặt xuyên suốt thời gian theo dõi. Khi dữ liệu gián đoạn, chỉ khẳng định mốc đã quan sát hoặc khoảng thời gian chứa mốc. |

Dùng số thập phân chính xác cho số tiền, giá rất nhỏ và phép so ngưỡng. Chỉ làm tròn khi hiển thị. Giá khớp lệnh, vốn hóa và thanh khoản là các đại lượng khác nhau. Hệ số trong ứng dụng mô tả dữ liệu thị trường quan sát được.

Khởi tạo cấu hình cá nhân với ngưỡng vốn hóa gốc tối thiểu 1.000 USD để xét mốc vốn hóa, thời hạn theo dõi 30 ngày và Telegram tắt cho đến khi có chat ID. Token dưới ngưỡng vẫn có trong danh sách phát hiện. Với cảnh báo x_giá, dùng cổng kiểm tra thanh khoản/độ mới riêng. Một call phát lúc T nhưng gửi Telegram trễ phải cho người dùng thấy cả hai thời điểm. Sự kiện quá khứ nhập bằng backfill chỉ được gắn nhãn “mô phỏng tại T” khi có dữ liệu tại T đủ để tái hiện quy tắc.

## 5. Ba bảng ưu tiên và lịch sử nghiên cứu

**Tại thời điểm t**, chỉ dùng dữ liệu đã biết đến t. Cùng màn hình có danh sách **Token mới xuất hiện** cho token còn quá trẻ để tính điểm ngày. Danh sách này cho chọn giai đoạn, tuổi, vốn hóa, thanh khoản, số người mua và tỷ lệ nắm giữ của các ví lớn nếu nguồn có. Cho sắp theo độ mới, dòng mua ròng hoặc thanh khoản. Hiển thị tuổi và độ phủ của từng tiêu chí. Mọi ngưỡng đều chỉnh được trong giao diện và xuất được thành tệp cấu hình.

Với token đã đủ **8 nến ngày UTC đã đóng liên tiếp, hợp lệ, có volume dương**, triển khai lại bảng ưu tiên của người dùng. Mỗi thành phần nằm trong [0,1]; ký hiệu `clip(x) = min(1,max(0,x))`.

| Thành phần | Định nghĩa mặc định | Điểm động lượng | Điểm đi ngang | Điểm biến động |
|---|---|---:|---:|---:|
| Tăng giá 7 ngày | `clip((close_t / close_(t−7) − 1) / 0,20)` | 45 | 0 | 0 |
| Hoạt động giao dịch | `R = volume_t / trung_vị_7_ngày_trước`, rồi `clip((R − 1) / 2)`. Volume cùng đơn vị và chuỗi tham chiếu. | 30 | 0 | 30 |
| Dải giá hẹp | `clip(1 − (high_max_7 / low_min_7 − 1) / 0,30)` | 0 | 70 | 0 |
| Giữ giá gần đỉnh | `clip(1 + (close_t / close_max_7 − 1) / 0,20)` | 25 | 30 | 0 |
| Biến động ngày | `clip(abs(close_t / close_(t−1) − 1) / 0,20)` | 0 | 0 | 70 |

Điểm từng cột là tổng các thành phần nhân trọng số. Kiểm tra tổng trọng số bằng 100. Đổi cấu hình tạo phiên bản mới, giữ vết để tái lập kết quả cũ. Hiển thị các yếu tố đóng góp lớn nhất và lý do thiếu điểm. Bộ nến 7 ngày dùng ngày hiện tại đã đóng và 6 ngày trước; mẫu volume nền dùng 7 ngày trước và loại ngày hiện tại.

**Trạng thái giá mặc định** theo thứ tự xét: dữ liệu lỗi hoặc cũ → không giao dịch khi xác minh volume bằng 0 → tăng/giảm sốc nếu close đổi ít nhất ±20% so với ngày trước → chưa đủ 8 nến → tăng có volume nếu lợi suất 7 ngày ≥10% và R ≥1,5 → suy yếu nếu lợi suất 7 ngày ≤−10% → đi ngang nếu dải giá 7 ngày ≤15% và trị tuyệt đối lợi suất 7 ngày ≤5% → chưa rõ xu hướng. Nếu dữ liệu giá hợp lệ nhưng rủi ro thanh khoản cao, hiển thị trạng thái giá **cùng** cờ thanh khoản.

**Lịch sử và kiểm định.** Cho nhập nến CSV đúng cặp/pool và đơn vị, đồng thời hỗ trợ ít nhất một nguồn lịch sử thật có tài liệu hoặc backfill swap từ block. Hiển thị thời điểm sớm nhất lấy được. Có hai gốc thời gian để chọn: từ giao dịch đầu có bằng chứng và từ call. Trên đồ thị đánh dấu launch, swap đầu, migration, call, cú sốc và các mốc x. Nến có cả hai ngưỡng tăng/giảm trong cùng kỳ được ghi “Chưa rõ thứ tự” khi thiếu trade hoặc nến nhỏ hơn.

Bảng kết quả có số call đủ thời gian quan sát, số chạm x10/x50/x100/x200/x500, tỷ lệ theo từng cửa sổ, số chưa kết thúc, số mất dữ liệu, số sụp giảm và số mất thanh khoản đã xác minh. Những token mất thanh khoản vẫn thuộc tập call ban đầu. Báo cả tỷ lệ trên **toàn bộ call đủ tuổi** và tỷ lệ trên **nhóm đủ độ phủ**, với mẫu số rõ ràng. Bên cạnh bảng mốc có phép thử riêng: trong các ngày có điểm động lượng ≥65, tỷ lệ có ít nhất một trong 7 giá đóng cửa kế tiếp ≥1,2 lần giá đóng hôm chấm điểm là bao nhiêu so với tất cả ngày đủ điều kiện? Tách tập chọn ngưỡng và tập kiểm tra theo thời gian. Không dùng đỉnh tương lai, danh sách token còn sống hôm nay hay nhiều repo cùng lặp một tín hiệu để nâng điểm quá khứ.

## 6. Giao diện cá nhân và cảnh báo

**Câu hỏi nghiên cứu chính trên giao diện:** “Token nào đã đạt x100 kể từ call, ở sàn nào, mất bao lâu, và lúc báo đầu tiên nó khác gì các token không đạt x10?” Cho lọc theo x_giá hoặc x_vốn_hóa, ngưỡng x10–x500 và cửa sổ 24h/7N/30N. Cho so nhóm đã đạt với nhóm không đạt trong cùng cửa sổ, cùng mạng, launchpad, tuần phát hiện và dải vốn hóa lúc call. So các thông tin đã có khi báo như tuổi, thanh khoản, volume và holder. Ghi số mẫu từng nhóm, phần trăm thiếu từng trường và danh sách bản ghi để người dùng mở đối chiếu.

- **Trang chính:** chọn mạng, sàn/launchpad, giai đoạn, ngưỡng thanh khoản, tuổi, khoảng thời gian và hồ sơ xếp hạng. Xem danh sách token mới, mục đang theo dõi, cảnh báo cần kiểm tra và tình trạng nguồn. Mỗi dòng có ticker, địa chỉ rút gọn có nút sao chép, pool, thời điểm cập nhật, điểm/lý do, giá, vốn hóa, thanh khoản, x hiện tại và đỉnh sau call.
- **Trang token:** biểu đồ giá và volume, lịch sử cảnh báo, pool trước/sau migration, bằng chứng giao dịch, mốc đạt và mức giảm. Hiển thị số token từng tạo bởi cùng ví, các lần chuyển pool đã xác minh, thay đổi vị thế nhà phát triển và giao dịch lớn với ngưỡng cấu hình. Phân biệt chuyển ví, bán qua swap và nhận phí. Chỉ gắn nhãn “đã bán” khi có giao dịch swap làm bằng chứng. Liên kết hồ sơ công khai và thuộc tính mạng xã hội là dữ liệu bổ sung có nguồn.
- **Telegram:** chế độ cá nhân theo chat ID cho phép. Có lệnh xem trạng thái nguồn, bảng xếp hạng, watchlist và bật/tắt nhóm cảnh báo. Thẻ đầu hiển thị thời điểm, địa chỉ token, pool, giá/vốn hóa tại call, thanh khoản, lý do xuất hiện và link đối chiếu. Mốc sau trả lời thẻ đầu. Một chế độ ít tin ưu tiên x10 trở lên, sụt mạnh, mất thanh khoản và thay đổi ví nhà phát triển. Telegram tắt thì web và lịch sử vẫn hoạt động.
- **Xuất dữ liệu:** CSV UTF-8 cho Excel, gồm cả token đã thất bại. Xuất được danh sách token, từng call, quan sát, sự kiện mốc và bảng thống kê. Có múi giờ rõ ở cột thời gian. Cài mặc định giao diện `Asia/Bangkok`, lưu trữ UTC. Người dùng có thể sao lưu/khôi phục cơ sở dữ liệu và cấu hình.

## 7. Mặc định vận hành

Đặt web ở `127.0.0.1`. API key và Telegram token đọc từ biến môi trường, che trong log và loại khỏi bản xuất. Tách cấu hình thích hợp cho người dùng vào một tệp có chú giải: nguồn/mạng bật, ngưỡng phát hiện, dữ liệu cũ sau bao lâu, mức thanh khoản để xác nhận, ngưỡng cá voi, mốc x, thời hạn theo dõi, chính sách chọn pool và giới hạn tin nhắn. Ghi rõ ngưỡng nào phụ thuộc mạng và cần hiệu chỉnh. Tên token và URL metadata là dữ liệu bên ngoài; escape khi hiển thị trên web và Telegram.

Ghi dữ liệu bằng các giao dịch có thể chạy lại. Khóa duy nhất cho sự kiện on-chain dùng mạng, định danh giao dịch và vị trí log/instruction. Khóa cho mốc dùng call, loại hệ số và ngưỡng. Dòng gửi Telegram có trạng thái chờ, đã gửi, lỗi hoặc không xác định. Khi Telegram timeout sau khi có thể đã nhận, giữ trạng thái không xác định và hỗ trợ xử lý lại có chủ đích, tránh spam qua các lần restart.

## 8. Bài nghiệm thu bắt buộc

Dùng dữ liệu tổng hợp có nhãn rõ cho tình huống khó và dùng smoke test thật để xác minh kết nối. Dữ liệu mẫu không cần API key.

| Bài kiểm tra | Kết quả phải quan sát được |
|---|---|
| Hai token trùng ticker, một trên Solana và một trên Base; một mint Solana do hai feed báo | Có hai token. Cùng mint có hai bằng chứng nguồn và chỉ một call cho cùng quy tắc trong cùng đợt theo dõi. |
| Token tạo trên Pump.fun, lên PumpSwap, sau đó có thêm pool Raydium | Một dòng lịch sử token, các pool riêng, giữ baseline ban đầu. Không suy diễn migration từ riêng ticker hoặc từ việc xuất hiện pool Raydium. |
| Call vốn hóa 20.000 USD, sau đó 240.000 và 1.100.000 USD | Lần lượt x12 và x55. Trong cấu hình mặc định ghi mọi mốc đã vượt, gửi mốc cao nhất từng lượt là x10 rồi x50. Restart và phát lại sự kiện vẫn giữ số mốc. |
| Từ cùng baseline, vốn hóa đạt 4.000.000 rồi 10.000.000 USD ở ngày thứ ba | Cửa sổ 7 ngày ghi x200 và x500. Thống kê cửa sổ 24 giờ giữ nguyên. |
| Giá gần như đứng yên, nguồn tăng cung; hoặc nguồn chỉ còn FDV | Kết quả x_giá và x_vốn_hóa khác nhau được ghi đúng. FDV đơn độc không kích hoạt cảnh báo x_vốn_hóa. |
| Vốn hóa từ baseline 20.000 lên 100.000 USD rồi xuống 15.000 USD | Đỉnh x5, mức hiện tại x0,75, giảm 25% từ call và giảm 85% từ đỉnh. Thẻ ghi đúng mốc so sánh. |
| Một nến có high vượt ngưỡng tăng và low vượt ngưỡng giảm, hoặc feed bị mất 3 giờ | Hiển thị khoảng chưa biết/thứ tự chưa xác định. Backfill có xuất xứ. Bảng tỷ lệ phân biệt chưa quan sát và đã xác nhận thất bại. |
| Giả lập 429, hết hạn key, restart lúc ghi mốc, Telegram tắt | Dữ liệu đã lưu vẫn đọc được; chờ theo hạn mức; ghi và khôi phục checkpoint; không nhân đôi call/mốc; dashboard hiển thị đúng nguồn lỗi. |
| Chạy lại xếp hạng ở ngày T rồi thêm dữ liệu ngày T+1 | Điểm ở T không đổi. Token chưa đủ 8 nến xuất hiện ở danh sách mới, điểm ngày để trống. Tổng trọng số sai được báo ngay khi lưu cấu hình. |
| Một feed trả danh sách rỗng, nguồn khác đang lỗi, Topic Rush được chọn trên Base | Phân biệt “không có kết quả”, “nguồn lỗi” và “không hỗ trợ trên mạng này”. |
| Smoke test trực tiếp theo từng adapter đã cấu hình | Lưu thời điểm thử, endpoint/phương thức, một token hoặc pool có thể mở đối chiếu, trường dữ liệu thật nhận được; với feed sự kiện yên ắng, xác minh kết nối bằng sự kiện đã biết nếu nguồn hỗ trợ tra lại. Ghi rõ adapter nào mới chỉ qua test mẫu. |

## 9. Thứ tự làm và định nghĩa hoàn tất

1. **Luồng cục bộ đầu tiên.** Tạo lưu trữ, migration, cấu hình mẫu và bộ phát lại sự kiện. Chạy được luồng tạo token → call → đổi pool → đạt x10 → sụt giảm, nhìn thấy trên web ngay cả khi chưa nhập key.
2. **Nối dữ liệu thật.** Thêm Pump.fun/PumpSwap, Raydium và DEX Screener, Meme Rush và Topic Rush. Kiểm tra từng adapter, độ tươi, dữ liệu thiếu và chồng lặp. Luôn ghi rõ nguồn nào cần RPC, API key hoặc quyền lịch sử.
3. **Đưa vào sử dụng cá nhân.** Hoàn thiện bộ lọc, điểm, Telegram, theo dõi nhiều cửa sổ, lịch sử, xuất CSV và sao lưu. Thêm màn hình trạng thái và chẩn đoán. Kiểm tra lại đường đi từ thao tác trên giao diện đến kết quả trong cơ sở dữ liệu.
4. **Bàn giao chạy được.** Cung cấp mã nguồn, migration, cấu hình mẫu không có bí mật, README tiếng Việt, lệnh khởi động nhanh, lệnh nạp demo, chạy live, backfill, replay, test và backup/restore. README có bảng **tính năng → nguồn → màn hình/lệnh → cách xác minh** và liệt kê các hạn chế còn lại. Trong báo cáo cuối, ghi lệnh đã chạy, số test đạt, nguồn đã thử trực tiếp, nguồn chỉ thử ngoại tuyến và điều kiện còn thiếu.

**Tiêu chuẩn cuối:** người dùng có thể mở dashboard, tìm một token, đọc lý do cảnh báo đầu tiên, xác định token đã hoặc chưa đạt x10/x100/x500 từ mốc nào, kiểm tra bằng chứng theo thời gian và xuất cả nhóm đạt lẫn nhóm không đạt để tự nghiên cứu.
