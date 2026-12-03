import { initDb, db, audit, now } from './db.js';
import { hashPassword } from './password.js';

const [, , emailArg, password] = process.argv;
const email = String(emailArg || '').trim().toLowerCase();
if (!email || !password) {
  console.error('الاستخدام: npm run set-password -- <email> <new-password>');
  process.exit(1);
}
if (password.length < 10) {
  console.error('كلمة المرور يجب أن تكون 10 أحرف على الأقل.');
  process.exit(1);
}
initDb();
const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
if (!user) {
  console.error('لا يوجد مستخدم بهذا البريد: ' + email);
  process.exit(1);
}
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
audit('إعادة تعيين كلمة المرور من الطرفية', null, 'cli');
console.log('تم تحديث كلمة المرور وإنهاء جميع الجلسات لهذا المستخدم في ' + now());
