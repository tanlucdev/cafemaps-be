# Đọc và ghi địa danh quán

PostgreSQL lưu trực tiếp trên `cafes`.

| API | PostgreSQL | Ý nghĩa |
| --- | --- | --- |
| `provinceCode` | `province_code` | Mã tỉnh/thành hiện hành, chuỗi hai chữ số |
| `districtSlug` | `district_slug` | Khu vực quận/huyện dùng để tìm quán, có thể là tên cũ |
| `wardSlug` | `ward_slug` | Phường/xã đã xác minh |
| `streetSlug` | `street_slug` | Phố/đường đã xác minh |

`address`, `addressEn`, `district` và `districtEn` giữ văn bản hiển thị. Ba index ghép `province_code` với từng slug vì người dùng có thể lọc theo phố hoặc phường trực tiếp trong một tỉnh. Các cột mới cho phép `NULL`.

## Prompt bàn giao

```text
Bạn là agent nhập và rà soát quán cho CafeMaps. Dùng URL và thông tin xác thực admin được cấp cho môi trường được giao. Thêm quán ở trạng thái bản nháp (isPublished: false). Chỉ cập nhật quán đúng chi nhánh.

1. Đọc GET /api/cafes/provinces để lấy mã tỉnh/thành hợp lệ. Mã là chuỗi, ví dụ Hà Nội "01", Đà Nẵng "48", TP.HCM "79". Dùng mã hành chính hiện hành. Ví dụ địa chỉ lịch sử Quảng Nam cần tra lại vị trí hiện hành trước khi quyết định mã.
2. Xác minh đúng chi nhánh bằng nguồn đáng tin như trang chính thức hoặc vị trí Maps. Tìm quán có sẵn bằng GET /api/admin/cafes?search=<tên hoặc địa chỉ> và xem GET /api/admin/cafes/<id>. Đối chiếu địa chỉ, toạ độ hoặc Google Maps trước khi chọn cập nhật hay tạo mới.
3. Giữ nguyên địa chỉ hiển thị trong address. Gửi provinceCode và các slug đã xác minh. Slug dùng chữ thường không dấu, chuyển đ thành d, nối từ bằng dấu gạch ngang. Ưu tiên slug đã dùng cho chính địa danh trong tỉnh đó. Dùng quan-1 cho Quận 1, cau-giay cho Cầu Giấy, tran-thai-tong cho phố Trần Thái Tông. districtSlug có thể là quận cũ nếu đó là khu vực tìm kiếm đã xác minh. Xác minh phường hiện hành riêng. Không suy ra địa danh từ tên thương hiệu hoặc số nhà.
4. Tạo bằng POST /api/admin/cafes. Sửa bằng PATCH /api/admin/cafes/<id>. Dùng camelCase. Khi sửa địa chỉ hoặc vị trí, xác minh lại cả bốn trường. Bỏ qua trường khi PATCH nếu muốn giữ giá trị hiện tại. Gửi null chỉ khi cần xoá giá trị đã biết là sai hoặc đã lỗi thời. Quán mới thiếu bằng chứng thì để trống trường tương ứng và báo cần rà soát.
5. Đọc lại GET /api/admin/cafes/<id> và so sánh với dữ liệu vừa gửi. Báo ID, mã tỉnh, slug đã ghi, nguồn xác minh và trường còn thiếu. Khi cần kiểm tra quán public, ví dụ GET /api/cafes?provinceCode=01&streetSlug=tran-thai-tong. Lọc nhiều tỉnh bằng provinceScopes=01,48,79. Kết hợp wardSlug với streetSlug khi tên phố trùng nhau trong tỉnh. Bản nháp chỉ kiểm tra qua API admin.
```
