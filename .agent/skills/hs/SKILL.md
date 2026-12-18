---
name: hs
description: Danh sách chuẩn 29 học sinh (5 nam / 24 nữ), quy ước nạp model theo giới tính và phân bổ màu tóc cho gameweb2.
---

# Quy ước danh sách 29 học sinh (`/hs`)

## 1. Danh sách chính thức (29 bạn)

### `gender: 'male'` (5 bạn)
1. `Khải Hoàn`
2. `Hoàng Nhân`
3. `Hoàng Phúc`
4. `Hoàng Quân`
5. `Minh Triết`

### `gender: 'female'` (24 bạn)
1. `Thiên Ái`
2. `Hải Anh`
3. `Minh Anh`
4. `Minh Châu`
5. `Diễm Chi`
6. `Se Kinl`
7. `Nhã Kỳ`
8. `Bảo Linh`
9. `Trúc Linh`
10. `Gia Mẫn`
11. `Bảo Nghi`
12. `Ánh Ngọc`
13. `Thiên Ngọc`
14. `Tâm Như`
15. `Thảo Như`
16. `Phúc Ni`
17. `Ngọc Thuận`
18. `Anh Thư`
19. `Minh Thư`
20. `Bảo Thy`
21. `Phương Trang`
22. `Thanh Vy`
23. `Tường Vy`
24. `Thanh Xuân`

## 2. Quy ước model & ngoại hình
- Mọi bạn `gender: 'male'` dùng model nam (ưu tiên `public/models/boy/` nếu có, hiện dự án dùng `public/models/student_male/scene.gltf`).
- Mọi bạn `gender: 'female'` dùng model nữ (ưu tiên `public/models/girl/` nếu có, hiện dự án dùng `public/models/student_female/scene.gltf`).
- Tỷ lệ màu tóc cố định cho 29 học sinh: **20 đen (70%) / 6 nâu (20%) / 3 vàng (10%)**, `clone()` riêng material cho từng học sinh.
- Khi thay đổi danh sách hoặc model học sinh, luôn đồng bộ trong `src/studentsData.js` và giữ nguyên đúng chính tả từng tên.
