# Meme Radar cá nhân

- Trả lời và viết giao diện bằng tiếng Việt.
- Mỗi lần nâng cấp tính năng hoặc thêm thông số, bắt buộc cập nhật trang Quản trị trong cùng lần sửa: giải thích ở `src/guide.ts` (`THONG_SO`, `NHAN`, `TINH_NANG`, `COT_CSV`) hoặc `NOTES` trong `src/config.ts`; thêm bản mới lên đầu `NANG_CAP`; tăng `version` trong `package.json`.
- Thêm việc cần thiết lập (khóa, tài khoản, quyền) thì thêm vào `thietLap` trong `src/guide.ts`.
- `test/quan-tri.test.ts` kiểm tra các điều trên. Không nới lỏng test này để cho qua; hãy viết phần giải thích còn thiếu.
- Chạy `npm run typecheck` và `npm test` trước khi bàn giao.
- Ứng dụng chỉ đọc: không thêm ví, seed phrase hay đặt lệnh. Bí mật chỉ nằm trong `.env`.
- Sau mỗi lần sửa đã qua test: commit và đẩy lên GitHub trước (`origin/main`). Vercel tự dựng website từ đó. Kho GitHub là công khai: rà khóa bí mật trước khi đẩy.
- Người dùng không muốn gõ lệnh: thao tác mới phải có nút ở trang Điều khiển.
