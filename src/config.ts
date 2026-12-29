import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, type Chain } from './util.ts';

type PerChain = Record<Chain, number>;
const pc = (solana: number, bsc: number, base: number): PerChain => ({ solana, bsc, base });

export const DEFAULTS = {
  nguon: { pumpfun: true, raydium_cpmm: true, raydium_clmm: true, dexscreener: true, memerush: true, topicrush: true, geckoterminal: true },
  mang: { solana: true, bsc: true, base: true },
  meme_rush: { chu_ky_giay: 90, protocol_solana: [1001, 1005, 1006, 1007], protocol_bsc: [2001, 2002], protocol_base: [3001] },
  phat_hien: {
    thanh_khoan_toi_thieu: pc(8000, 8000, 8000), von_hoa_toi_thieu: 10000, von_hoa_toi_da: 5000000, tuoi_toi_da_phut: 1440,
    holder_toi_thieu: 50, top10_toi_da_phan_tram: 50, mua_rong_toi_thieu_usd: 0,
  },
  chat_luong: { du_lieu_cu_giay: 300, thanh_khoan_xac_nhan: pc(3000, 3000, 3000), lech_gia_pool_phan_tram: 50, nhay_bat_thuong_x: 100, doi_cung_phan_tram: 5, mat_thanh_khoan_usd: 500, mat_thanh_khoan_phan_tram: 90 },
  chon_pool: { thanh_khoan_toi_thieu: 1000, ty_le_doi_pool: 1.2 },
  moc: { danh_sach: [2, 5, 10, 25, 50, 100, 200, 500], gui_theo_gia: true, gui_theo_von_hoa: true, von_hoa_goc_toi_thieu: 1000 },
  sut_giam: { tu_call_phan_tram: [50, 80], tu_dinh_phan_tram: [50, 80] },
  theo_doi: { so_ngay: 30, mau_duoi_1_gio_giay: 60, mau_duoi_24_gio_giay: 300, mau_duoi_7_ngay_giay: 1800, mau_con_lai_giay: 7200, do_phu_toi_thieu: 0.7, giu_du_lieu_tho_ngay: 3 },
  vi: { ca_voi_usd: 2000, so_pool_nghe_truc_tiep: 8, chu_ky_so_du_dev_phut: 15 },
  canh_bao: { call_moi: true, moc_x: true, sut_giam: true, mat_thanh_khoan: true, vi_dev: true, ca_voi: false, phi: false, token_moi: false, chuyen_dex: false, quy_ao: true, che_do_it_tin: false, toi_da_moi_phut: 15 },
  xep_hang: {
    dong_luong: { tang_7n: 45, giao_dich: 30, dai_hep: 0, gan_dinh: 25, bien_dong: 0 },
    di_ngang: { tang_7n: 0, giao_dich: 0, dai_hep: 70, gan_dinh: 30, bien_dong: 0 },
    bien_dong: { tang_7n: 0, giao_dich: 30, dai_hep: 0, gan_dinh: 0, bien_dong: 70 },
  },
  quy_day_trade: { bat: true, von_usd: 1000, rui_ro_phan_tram: 1, toi_da_lenh: 4, don_bay_toi_da: 3, so_coin: 10 },
  quy_scalping: { bat: true, von_usd: 1000, rui_ro_phan_tram: 0.5, toi_da_lenh: 4, don_bay_toi_da: 5, so_coin: 6 },
  quy_scalping_rui_ro: { bat: true, von_usd: 1000, rui_ro_phan_tram: 3, toi_da_lenh: 4, don_bay_toi_da: 20, so_coin: 6 },
  quy_an_ngan: { bat: true, von_usd: 1000, rui_ro_phan_tram: 1, toi_da_lenh: 4, don_bay_toi_da: 5, so_coin: 6 },
  quy_btc: { bat: true, von_ngay_usd: 1000, ky_quy_usd: 100, don_bay: 20 },
  quy_ao: { bat: true, von_usd: 1000, so_ngay: 15, muc_tieu_x: 5, so_token_muc_tieu: 10, gia_tri_muc_tieu_x: 5, phi_phan_tram: 1, truot_gia_phan_tram: 1, tu_toi_uu: true, vao_smc: true, smc_von_ngay: 1000, smc_von_lenh: 50,
    chia_von: { ngay: 50, tuan: 30, thang: 20 }, nuoi: { ngay_sang_tuan: 30, ngay_sang_thang: 20, tuan_sang_thang: 30 } },
  tac_tu: { tham_dinh: true, nghien_cuu_ai: true, ngan_sach_usd_ngay: 0.3, gia_vao_usd_trieu: 0.3, gia_ra_usd_trieu: 1.2, gio_bao_cao: 8 },
  sao_luu: { tu_dong: false, moi_gio: 24, giu_ban: 3 },
  hien_thi: { mui_gio: 'Asia/Bangkok' },
};
export type Config = typeof DEFAULTS;

/** Chú giải dùng chung cho tệp cấu hình và giao diện. Khóa là đường dẫn trong Config. */
export const NOTES: Record<string, string> = {
  'nguon': 'Bật/tắt từng nguồn dữ liệu',
  'nguon.pumpfun': 'Sự kiện Pump.fun và PumpSwap đọc từ RPC Solana',
  'nguon.raydium_cpmm': 'Pool CPMM mới từ giao dịch tạo pool trên chuỗi',
  'nguon.raydium_clmm': 'Pool CLMM từ GeckoTerminal rồi xác minh chủ sở hữu tài khoản. Độ phủ một phần',
  'nguon.dexscreener': 'Giá, vốn hóa, thanh khoản, volume của cặp',
  'nguon.memerush': 'Binance Meme Rush: mới tạo, sắp chuyển, đã chuyển',
  'nguon.topicrush': 'Binance Topic Rush (Solana, BSC)',
  'nguon.geckoterminal': 'Nến ngày lịch sử',
  'mang': 'Bật/tắt từng mạng',
  'mang.solana': 'Có đủ giá, danh sách và sự kiện trên chuỗi',
  'mang.bsc': 'Chỉ có giá và danh sách',
  'mang.base': 'Chỉ có giá và danh sách',
  'meme_rush': 'Phạm vi quét Meme Rush',
  'meme_rush.chu_ky_giay': 'Số giây giữa hai lượt quét đủ các danh sách',
  'meme_rush.protocol_solana': 'Mã launchpad Solana: 1001 Pump.fun, 1005 Raydium AMM, 1006 CPMM, 1007 CLMM',
  'meme_rush.protocol_bsc': 'Mã launchpad BSC: 2001 Four.meme, 2002 Flap',
  'meme_rush.protocol_base': 'Mã launchpad Base: 3001 Clanker',
  'phat_hien': 'Điều kiện tạo call. Đổi giá trị sẽ tạo phiên bản chiến lược mới; call cũ giữ nguyên',
  'phat_hien.thanh_khoan_toi_thieu': 'USD, PHỤ THUỘC MẠNG, cần hiệu chỉnh theo dữ liệu bạn thu được',
  'phat_hien.von_hoa_toi_thieu': 'USD',
  'phat_hien.von_hoa_toi_da': 'USD',
  'phat_hien.tuoi_toi_da_phut': 'Tuổi tính từ lúc tạo; thiếu thì tính từ lúc thấy lần đầu và ghi rõ',
  'phat_hien.holder_toi_thieu': 'Bỏ qua tiêu chí khi đặt 0',
  'phat_hien.top10_toi_da_phan_tram': 'Tỷ lệ nắm giữ của 10 ví lớn nhất; đặt 100 để bỏ qua',
  'phat_hien.mua_rong_toi_thieu_usd': 'Chỉ xét khi nguồn có trường này',
  'chat_luong': 'Cổng kiểm tra trước khi công nhận mốc',
  'chat_luong.du_lieu_cu_giay': 'Quan sát trễ hơn số giây này bị coi là cũ',
  'chat_luong.thanh_khoan_xac_nhan': 'USD, PHỤ THUỘC MẠNG. Dưới mức này mốc nằm ở Chờ xác minh',
  'chat_luong.lech_gia_pool_phan_tram': 'Lệch giá giữa các pool đủ thanh khoản lớn hơn mức này thì chờ xác minh',
  'chat_luong.nhay_bat_thuong_x': 'Một mẫu tăng quá số lần này so với mẫu trước cần thêm một mẫu xác nhận',
  'chat_luong.doi_cung_phan_tram': 'Cung suy ra (vốn hóa / giá) lệch quá mức này so với lúc call thì mốc vốn hóa chờ xác minh',
  'chat_luong.mat_thanh_khoan_usd': 'Thanh khoản dưới mức này (USD) là một điều kiện của mất thanh khoản',
  'chat_luong.mat_thanh_khoan_phan_tram': 'Và giảm ít nhất bấy nhiêu % so với lúc call, ở hai mẫu liên tiếp',
  'chon_pool': 'Chọn pool tham chiếu: thanh khoản đáng tin cao nhất, hòa thì theo địa chỉ',
  'chon_pool.thanh_khoan_toi_thieu': 'USD',
  'chon_pool.ty_le_doi_pool': 'Pool mới phải sâu hơn pool hiện tại từng này lần mới đổi',
  'moc': 'Mốc nhân kể từ call',
  'moc.danh_sach': 'Có thể thêm 1.1, 1.25, 1.5, 1.75, 20, 30, 75',
  'moc.gui_theo_gia': 'Gửi tin cho x giá',
  'moc.gui_theo_von_hoa': 'Gửi tin cho x vốn hóa',
  'moc.von_hoa_goc_toi_thieu': 'USD. Call có vốn hóa gốc thấp hơn không xét mốc vốn hóa',
  'sut_giam': 'Mức sụt giảm để gắn cờ và báo',
  'sut_giam.tu_call_phan_tram': 'So với giá lúc call',
  'sut_giam.tu_dinh_phan_tram': 'So với đỉnh giá sau call',
  'theo_doi': 'Thời hạn và tần suất lấy mẫu theo tuổi call',
  'theo_doi.so_ngay': 'Tối thiểu 30 để đủ cửa sổ 30 ngày',
  'theo_doi.mau_duoi_1_gio_giay': 'Giây giữa hai mẫu khi call dưới 1 giờ. Nhỏ hơn thì ít sót đỉnh nhưng tốn hạn mức',
  'theo_doi.mau_duoi_24_gio_giay': 'Giây giữa hai mẫu khi call từ 1 đến 24 giờ',
  'theo_doi.mau_duoi_7_ngay_giay': 'Giây giữa hai mẫu khi call từ 1 đến 7 ngày',
  'theo_doi.mau_con_lai_giay': 'Giây giữa hai mẫu khi call trên 7 ngày',
  'theo_doi.do_phu_toi_thieu': 'Từ 0 đến 1. Dưới mức này không kết luận là không đạt',
  'theo_doi.giu_du_lieu_tho_ngay': 'Số ngày giữ mẫu giá và giao dịch của token chưa có call, không được theo dõi. Mỗi ngày tốn khoảng 0,6 GB',
  'vi': 'Theo dõi ví',
  'vi.ca_voi_usd': 'Giao dịch từ mức này (USD) được ghi là cá voi. PHỤ THUỘC MẠNG',
  'vi.so_pool_nghe_truc_tiep': 'Số token Pump đang theo dõi được nghe từng giao dịch. Tăng khi có RPC riêng',
  'vi.chu_ky_so_du_dev_phut': 'Chu kỳ kiểm tra số dư ví tạo của token đang theo dõi',
  'canh_bao': 'Nhóm tin Telegram. Tắt nhóm không ảnh hưởng dữ liệu trên web',
  'canh_bao.call_moi': 'Tin khi có call mới',
  'canh_bao.moc_x': 'Tin khi đạt mốc x',
  'canh_bao.sut_giam': 'Tin khi giảm tới mức cấu hình',
  'canh_bao.mat_thanh_khoan': 'Tin khi pool mất thanh khoản',
  'canh_bao.vi_dev': 'Tin khi ví dev bán, chuyển hoặc giảm số dư',
  'canh_bao.ca_voi': 'Tin khi có giao dịch từ mức cá voi',
  'canh_bao.phi': 'Tin khi nhận hoặc phân phối phí',
  'canh_bao.token_moi': 'Tin cho mỗi token vừa tạo. Rất nhiều tin',
  'canh_bao.chuyen_dex': 'Tin khi token chuyển sang DEX',
  'canh_bao.quy_ao': 'Tin báo cáo mỗi ngày và cảnh báo của tác tử giám sát',
  'canh_bao.che_do_it_tin': 'Chỉ gửi x10 trở lên, sụt mạnh nhất, mất thanh khoản và thay đổi ví dev',
  'canh_bao.toi_da_moi_phut': 'Giới hạn số tin mỗi phút',
  'xep_hang': 'Trọng số ba bảng. Mỗi bảng phải có tổng đúng 100',
  'xep_hang.*.tang_7n': 'Trọng số của mức tăng giá 7 ngày, đầy điểm khi tăng từ 20%',
  'xep_hang.*.giao_dich': 'Trọng số của volume so với trung vị 7 ngày trước, đầy điểm khi gấp 3',
  'xep_hang.*.dai_hep': 'Trọng số của biên độ hẹp 7 ngày',
  'xep_hang.*.gan_dinh': 'Trọng số của việc giá đóng cửa còn gần đỉnh 7 ngày',
  'xep_hang.*.bien_dong': 'Trọng số của mức đổi giá trong ngày, đầy điểm khi đổi từ 20%',
  'quy_day_trade': 'Quỹ Day Trade: lệnh ảo theo SMC trên giá Binance Futures. Không có lệnh thật',
  'quy_day_trade.bat': 'Tắt thì ngừng tìm tín hiệu và ngừng theo dõi lệnh ảo đang mở',
  'quy_day_trade.von_usd': 'Vốn ảo lúc mở quỹ. Đổi số này không ảnh hưởng quỹ đang chạy',
  'quy_day_trade.rui_ro_phan_tram': 'Phần trăm vốn mất nếu một lệnh chạm cắt lỗ',
  'quy_day_trade.toi_da_lenh': 'Số lệnh đang mở và đang chờ cùng lúc',
  'quy_day_trade.don_bay_toi_da': 'Tổng giá trị lệnh tối đa bằng mấy lần vốn',
  'quy_day_trade.so_coin': 'Số coin lớn được giao dịch, từ 1 đến 10, theo thứ tự BTC, ETH, SOL, XRP, BNB, DOGE, LINK, ADA, AVAX, SUI',
  'quy_scalping': 'Quỹ Scalping: lệnh ảo FVG trên nến 1 và 5 phút, đóng trong vài giờ. Không có lệnh thật',
  'quy_scalping.bat': 'Tắt thì ngừng tìm tín hiệu và ngừng theo dõi lệnh ảo đang mở',
  'quy_scalping.von_usd': 'Vốn ảo lúc mở quỹ. Đổi số này không ảnh hưởng quỹ đang chạy',
  'quy_scalping.rui_ro_phan_tram': 'Phần trăm vốn mất nếu một lệnh chạm cắt lỗ',
  'quy_scalping.toi_da_lenh': 'Số lệnh đang mở và đang chờ cùng lúc',
  'quy_scalping.don_bay_toi_da': 'Tổng giá trị lệnh tối đa bằng mấy lần vốn. Cắt lỗ gần nên cần cao hơn Quỹ Day Trade',
  'quy_scalping.so_coin': 'Số coin lớn được giao dịch, từ 1 đến 10, theo cùng thứ tự với Quỹ Day Trade',
  'quy_scalping_rui_ro': 'Quỹ Scalping rủi ro: lệnh ảo nhắm lãi 5 đến 10 lần rủi ro, thua nhiều hơn thắng. Không có lệnh thật',
  'quy_scalping_rui_ro.bat': 'Tắt thì ngừng tìm tín hiệu và ngừng theo dõi lệnh ảo đang mở',
  'quy_scalping_rui_ro.von_usd': 'Vốn ảo lúc mở quỹ. Đổi số này không ảnh hưởng quỹ đang chạy',
  'quy_scalping_rui_ro.rui_ro_phan_tram': 'Phần trăm vốn mất nếu một lệnh chạm cắt lỗ. Từ 5 trở lên thì khả năng mất nửa quỹ tăng rất nhanh',
  'quy_scalping_rui_ro.toi_da_lenh': 'Số lệnh đang mở và đang chờ cùng lúc',
  'quy_scalping_rui_ro.don_bay_toi_da': 'Tổng giá trị lệnh tối đa bằng mấy lần vốn',
  'quy_scalping_rui_ro.so_coin': 'Số coin lớn được giao dịch, từ 1 đến 10, theo cùng thứ tự với Quỹ Day Trade',
  'quy_an_ngan': 'Quỹ Ăn ngắn: lệnh ảo gồng lãi và gồng lỗ linh hoạt, có trần lỗ, đóng hết trước nửa đêm. Không có lệnh thật',
  'quy_an_ngan.bat': 'Tắt thì ngừng tìm tín hiệu và ngừng theo dõi lệnh ảo đang mở',
  'quy_an_ngan.von_usd': 'Vốn ảo lúc mở quỹ. Đổi số này không ảnh hưởng quỹ đang chạy',
  'quy_an_ngan.rui_ro_phan_tram': 'Trần lỗ của một lệnh, tính bằng phần trăm vốn',
  'quy_an_ngan.toi_da_lenh': 'Số lệnh đang mở và đang chờ cùng lúc',
  'quy_an_ngan.don_bay_toi_da': 'Tổng giá trị lệnh tối đa bằng mấy lần vốn',
  'quy_an_ngan.so_coin': 'Số coin lớn được giao dịch, từ 1 đến 10, theo cùng thứ tự với Quỹ Day Trade',
  'quy_btc': 'BTC đòn bẩy: lệnh ảo SMC mua và bán khống BTC trên giá Aster, sàn hợp đồng chạy trên BNB Chain. Không có lệnh thật',
  'quy_btc.bat': 'Tắt thì ngừng tìm tín hiệu và ngừng theo dõi lệnh ảo đang mở',
  'quy_btc.von_ngay_usd': 'Tiền ảo nạp đầu mỗi ngày. Cuối ngày đóng hết lệnh và rút toàn bộ',
  'quy_btc.ky_quy_usd': 'Ký quỹ ảo của mỗi lệnh, cũng là số tiền mất nếu bị thanh lý',
  'quy_btc.don_bay': 'Giá trị lệnh bằng mấy lần ký quỹ, từ 2 đến 50. Lệnh đang mở giữ mức cũ',
  'quy_ao': 'Quỹ ảo: mua bán trên giấy bằng giá thật để đo bộ lọc. Không có lệnh thật',
  'quy_ao.bat': 'Tắt thì ngừng tìm, ngừng mua và ngừng theo dõi giá của quỹ ảo',
  'quy_ao.von_usd': 'Vốn ảo lúc mở quỹ. Đổi số này không ảnh hưởng quỹ đang chạy',
  'quy_ao.so_ngay': 'Số ngày của một chu kỳ đo mục tiêu. Hết chu kỳ chỉ ghi kết quả rồi đo tiếp, không bán lệnh nào',
  'quy_ao.muc_tieu_x': 'Số lần tăng để một token được tính là đạt mục tiêu',
  'quy_ao.so_token_muc_tieu': 'Số token đạt mục tiêu cần có mỗi chu kỳ',
  'quy_ao.gia_tri_muc_tieu_x': 'Số lần vốn cần nhân lên mỗi chu kỳ',
  'quy_ao.phi_phan_tram': 'Phí mỗi lần mua hoặc bán, gồm phí sàn và phí mạng ước tính',
  'quy_ao.truot_gia_phan_tram': 'Trượt giá do chậm trễ, cộng thêm vào phần trượt tính theo độ sâu pool',
  'quy_ao.chia_von': 'Phần trăm vốn cho ba ngăn, tổng phải bằng 100. Áp dụng lúc mở quỹ',
  'quy_ao.chia_von.ngay': 'Lướt trong ngày, chốt ở x2 và x3',
  'quy_ao.chia_von.tuan': 'Giữ tới 14 ngày, nhắm x5',
  'quy_ao.chia_von.thang': 'Giữ tới 30 ngày hoặc lâu hơn khi đang lãi, nhắm x10 trở lên',
  'quy_ao.nuoi': 'Lấy ngắn nuôi dài: phần trăm lãi ròng mới được chuyển sang ngăn dài hơn. Phần còn lại ở lại ngăn cũ',
  'quy_ao.nuoi.ngay_sang_tuan': 'Phần lãi ngăn ngày chuyển sang ngăn tuần',
  'quy_ao.nuoi.ngay_sang_thang': 'Phần lãi ngăn ngày chuyển sang ngăn tháng',
  'quy_ao.nuoi.tuan_sang_thang': 'Phần lãi ngăn tuần chuyển sang ngăn tháng',
  'quy_ao.smc_von_ngay': 'Số USD ảo mỗi bộ SMC có vào đầu mỗi ngày. Đổi thì bảng các ngày trước cũng tính lại theo số mới',
  'quy_ao.smc_von_lenh': 'Số USD ảo cho mỗi lệnh SMC trong ngày. Lệnh càng nhỏ càng ít bỏ lỡ tín hiệu vì hết tiền',
  'quy_ao.vao_smc': 'Ngăn ngày chờ 2 giờ rồi chỉ mua khi giá tạo đáy cao hơn và phá đỉnh. Tắt thì mua ngay khi token đạt bộ lọc như trước',
  'quy_ao.tu_toi_uu': 'Tự đổi bộ lọc khi có bộ thắng trên dữ liệu kiểm chứng. Tắt thì chỉ ghi nhận xét',
  'tac_tu': 'Các tác tử làm việc cho quỹ ảo',
  'tac_tu.tham_dinh': 'Kiểm hợp đồng bằng GoPlus trước khi mua ảo. Token có dấu hiệu không bán được thì không mua',
  'tac_tu.nghien_cuu_ai': 'Hỏi ý kiến AI cho token đạt bộ lọc. Cần khóa AI ở Quản trị',
  'tac_tu.ngan_sach_usd_ngay': 'Trần chi phí AI mỗi ngày. Hết trần thì ngừng hỏi tới ngày sau',
  'tac_tu.gia_vao_usd_trieu': 'Giá một triệu token gửi lên AI, dùng để tính chi phí. Sửa theo bảng giá nhà cung cấp',
  'tac_tu.gia_ra_usd_trieu': 'Giá một triệu token AI trả về',
  'tac_tu.gio_bao_cao': 'Báo cáo mỗi ngày từ giờ này, theo múi giờ hiển thị',
  'sao_luu': 'Sao lưu tự động vào data/backups',
  'sao_luu.tu_dong': 'Bật thì bộ thu thập tự sao lưu theo chu kỳ',
  'sao_luu.moi_gio': 'Số giờ giữa hai lần tự sao lưu',
  'sao_luu.giu_ban': 'Số bản tự động được giữ; bản cũ hơn bị xóa. Bản bạn tự tạo không bị xóa. Mỗi bản nặng gần bằng cơ sở dữ liệu',
  'hien_thi': 'Cách hiển thị',
  'hien_thi.mui_gio': 'Dữ liệu luôn lưu UTC; đây chỉ là múi giờ hiển thị',
};

export const CONFIG_PATH = process.env.RADAR_CONFIG ?? path.join(ROOT, 'config', 'cau-hinh.jsonc');

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function stripComments(s: string): string {
  return s.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, q) => q ?? '').replace(/,(\s*[}\]])/g, '$1');
}

/** Ghép với mặc định và kiểm tra. Trả về danh sách lỗi tiếng Việt thay vì tự sửa giá trị sai. */
export function validate(input: unknown): { cfg: Config; errors: string[] } {
  const errors: string[] = [];
  const walk = (def: unknown, val: unknown, p: string): unknown => {
    if (val === undefined) return structuredClone(def);
    if (isObj(def)) {
      if (!isObj(val)) { errors.push(`${p}: phải là một nhóm giá trị`); return structuredClone(def); }
      for (const k of Object.keys(val)) if (!(k in def)) errors.push(`${p ? p + '.' : ''}${k}: tên cấu hình không tồn tại`);
      return Object.fromEntries(Object.keys(def).map(k => [k, walk(def[k], val[k], p ? `${p}.${k}` : k)]));
    }
    if (Array.isArray(def)) {
      if (!Array.isArray(val) || val.some(x => typeof x !== 'number' || !Number.isFinite(x) || x <= 0)) { errors.push(`${p}: phải là danh sách số dương`); return def; }
      return [...new Set(val as number[])].sort((a, b) => a - b);
    }
    if (typeof val !== typeof def || (typeof val === 'number' && (!Number.isFinite(val) || val < 0))) { errors.push(`${p}: ${typeof def === 'number' ? 'phải là số không âm' : typeof def === 'boolean' ? 'phải là true hoặc false' : 'phải là chữ'}`); return def; }
    return val;
  };
  const cfg = walk(DEFAULTS, input, '') as Config;
  for (const [name, w] of Object.entries(cfg.xep_hang)) {
    const sum = Object.values(w).reduce((a, b) => a + Math.round(b * 1e6), 0) / 1e6;
    if (sum !== 100) errors.push(`xep_hang.${name}: tổng trọng số là ${sum}, phải bằng 100`);
  }
  if (cfg.moc.danh_sach.some(x => x <= 1)) errors.push('moc.danh_sach: mọi mốc phải lớn hơn 1');
  if (!cfg.moc.danh_sach.length) errors.push('moc.danh_sach: cần ít nhất một mốc');
  for (const k of ['tu_call_phan_tram', 'tu_dinh_phan_tram'] as const) if (cfg.sut_giam[k].some(x => x >= 100)) errors.push(`sut_giam.${k}: phải nhỏ hơn 100`);
  if (cfg.theo_doi.do_phu_toi_thieu > 1) errors.push('theo_doi.do_phu_toi_thieu: phải từ 0 đến 1');
  if (cfg.theo_doi.so_ngay < 1) errors.push('theo_doi.so_ngay: tối thiểu 1');
  for (const k of ['mau_duoi_1_gio_giay', 'mau_duoi_24_gio_giay', 'mau_duoi_7_ngay_giay', 'mau_con_lai_giay'] as const) if (cfg.theo_doi[k] < 15) errors.push(`theo_doi.${k}: tối thiểu 15 giây`);
  if (cfg.theo_doi.giu_du_lieu_tho_ngay < 1) errors.push('theo_doi.giu_du_lieu_tho_ngay: tối thiểu 1');
  if (cfg.meme_rush.chu_ky_giay < 30) errors.push('meme_rush.chu_ky_giay: tối thiểu 30 giây');
  for (const k of ['quy_day_trade', 'quy_scalping', 'quy_scalping_rui_ro', 'quy_an_ngan'] as const) { const d = cfg[k]; if (d.von_usd < 50) errors.push(`${k}.von_usd: tối thiểu 50`); if (d.rui_ro_phan_tram <= 0 || d.rui_ro_phan_tram > 5) errors.push(`${k}.rui_ro_phan_tram: phải trên 0 và không quá 5`); if (!Number.isInteger(d.so_coin) || d.so_coin < 1 || d.so_coin > 10) errors.push(`${k}.so_coin: số nguyên từ 1 đến 10`); if (!Number.isInteger(d.toi_da_lenh) || d.toi_da_lenh < 1) errors.push(`${k}.toi_da_lenh: số nguyên từ 1`); if (d.don_bay_toi_da < 1 || d.don_bay_toi_da > 20) errors.push(`${k}.don_bay_toi_da: từ 1 đến 20`); }
  if (cfg.quy_btc.von_ngay_usd < cfg.quy_btc.ky_quy_usd) errors.push('quy_btc.von_ngay_usd: phải từ bằng quy_btc.ky_quy_usd'); if (cfg.quy_btc.ky_quy_usd < 5) errors.push('quy_btc.ky_quy_usd: tối thiểu 5'); if (cfg.quy_btc.don_bay < 2 || cfg.quy_btc.don_bay > 50) errors.push('quy_btc.don_bay: từ 2 đến 50');
  if (cfg.quy_ao.von_usd < 50) errors.push('quy_ao.von_usd: tối thiểu 50');
  if (cfg.quy_ao.smc_von_lenh < 5 || cfg.quy_ao.smc_von_lenh > cfg.quy_ao.smc_von_ngay) errors.push('quy_ao.smc_von_lenh: từ 5 đến bằng quy_ao.smc_von_ngay');
  if (cfg.quy_ao.so_ngay < 1) errors.push('quy_ao.so_ngay: tối thiểu 1');
  { const { ngay, tuan, thang } = cfg.quy_ao.chia_von, u = cfg.quy_ao.nuoi; if (Math.abs(ngay + tuan + thang - 100) > 1e-6) errors.push('quy_ao.chia_von: tổng ba ngăn phải bằng 100'); if (u.ngay_sang_tuan + u.ngay_sang_thang > 100 || u.tuan_sang_thang > 100) errors.push('quy_ao.nuoi: không chuyển quá 100% lãi'); }
  if (cfg.quy_ao.muc_tieu_x <= 1) errors.push('quy_ao.muc_tieu_x: phải lớn hơn 1');
  for (const k of ['phi_phan_tram', 'truot_gia_phan_tram'] as const) if (cfg.quy_ao[k] >= 50) errors.push(`quy_ao.${k}: phải nhỏ hơn 50`);
  if (cfg.tac_tu.gio_bao_cao > 23) errors.push('tac_tu.gio_bao_cao: từ 0 đến 23');
  if (cfg.sao_luu.moi_gio < 1) errors.push('sao_luu.moi_gio: tối thiểu 1');
  if (cfg.sao_luu.giu_ban < 1) errors.push('sao_luu.giu_ban: tối thiểu 1');
  if (cfg.chon_pool.ty_le_doi_pool < 1) errors.push('chon_pool.ty_le_doi_pool: tối thiểu 1');
  try { new Intl.DateTimeFormat('vi', { timeZone: cfg.hien_thi.mui_gio }); } catch { errors.push('hien_thi.mui_gio: múi giờ không tồn tại'); }
  return { cfg, errors };
}

export function render(cfg: Config): string {
  const out = ['// Cấu hình Meme Radar. Sửa tệp này hoặc sửa trong trang Cấu hình; bộ thu thập tự nạp lại.', '// Không đặt API key hay Telegram token ở đây. Chúng nằm trong tệp .env.'];
  const w = (v: Record<string, unknown>, p: string, ind: string) => {
    const ks = Object.keys(v);
    ks.forEach((k, i) => {
      const q = p ? `${p}.${k}` : k, c = i < ks.length - 1 ? ',' : '', note = NOTES[q];
      if (note) out.push(`${ind}// ${note}`);
      if (isObj(v[k]) && !p) { out.push(`${ind}"${k}": {`); w(v[k], q, ind + '  '); out.push(`${ind}}${c}`); }
      else out.push(`${ind}"${k}": ${JSON.stringify(v[k])}${c}`);
    });
  };
  out.push('{'); w(cfg, '', '  '); out.push('}');
  return out.join('\n') + '\n';
}

export function saveConfig(cfg: Config, file = CONFIG_PATH): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', render(cfg), 'utf8'); renameSync(file + '.tmp', file);
}
export function parseConfig(text: string): Config {
  const { cfg, errors } = validate(JSON.parse(stripComments(text)));
  if (errors.length) throw new Error('Cấu hình sai: ' + errors.join('; '));
  return cfg;
}
export function loadConfig(file = CONFIG_PATH): Config {
  if (!existsSync(file)) saveConfig(structuredClone(DEFAULTS), file);
  return parseConfig(readFileSync(file, 'utf8'));
}
export const configMtime = (file = CONFIG_PATH) => (existsSync(file) ? statSync(file).mtimeMs : 0);
export const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
