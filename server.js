const express = require('express');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use('/public', express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./quiz.db');

const schema = `
CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  teacher_id INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id)
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  type TEXT NOT NULL,
  FOREIGN KEY (test_id) REFERENCES tests(id)
);
CREATE TABLE IF NOT EXISTS choices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  is_correct INTEGER DEFAULT 0,
  points REAL DEFAULT 0,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  score REAL DEFAULT 0,
  submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (test_id) REFERENCES tests(id),
  FOREIGN KEY (student_id) REFERENCES students(id)
);
CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  choice_id INTEGER,
  text_answer TEXT,
  points_awarded REAL DEFAULT 0,
  FOREIGN KEY (submission_id) REFERENCES submissions(id),
  FOREIGN KEY (question_id) REFERENCES questions(id),
  FOREIGN KEY (choice_id) REFERENCES choices(id)
);
`;
db.exec(schema);

function run(sql, params=[]) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err); else resolve(this);
    });
  });
}
function all(sql, params=[]) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err); else resolve(rows);
    });
  });
}
function get(sql, params=[]) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err); else resolve(row);
    });
  });
}

app.get('/', async (req, res) => {
  const tests = await all('SELECT t.*, teachers.name AS teacher_name FROM tests t LEFT JOIN teachers ON t.teacher_id=teachers.id');
  res.render('index', { tests });
});

app.get('/create-sample', async (req, res) => {
  try {
    const teacher = await run('INSERT INTO teachers (name) VALUES (?)', ['أ/ نوف الحربي']);
    const teacher_id = teacher.lastID;
    const student = await run('INSERT INTO students (name) VALUES (?)', ['طالب تجريبي']);
    const student_id = student.lastID;
    const test = await run('INSERT INTO tests (title, teacher_id) VALUES (?, ?)', ['اختبار تجريبي', teacher_id]);
    const test_id = test.lastID;
    const q1 = await run('INSERT INTO questions (test_id, text, type) VALUES (?,?,?)', [test_id, 'ما هي عاصمة السعودية؟', 'mcq']);
    const q1_id = q1.lastID;
    await run('INSERT INTO choices (question_id, text, is_correct, points) VALUES (?,?,?,?)', [q1_id, 'الرياض', 1, 1]);
    await run('INSERT INTO choices (question_id, text, is_correct, points) VALUES (?,?,?,?)', [q1_id, 'جدة', 0, 0]);
    const q2 = await run('INSERT INTO questions (test_id, text, type) VALUES (?,?,?)', [test_id, 'اكتب اسمك الكامل', 'text']);
    res.send('تم إنشاء مثال تجريبي. <a href="/">رجوع</a>');
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/tests/:id', async (req, res) => {
  const testId = req.params.id;
  const test = await get('SELECT t.*, teachers.name AS teacher_name FROM tests t LEFT JOIN teachers ON t.teacher_id=teachers.id WHERE t.id=?', [testId]);
  const questions = await all('SELECT * FROM questions WHERE test_id=?', [testId]);
  for (let q of questions) {
    if (q.type === 'mcq') {
      q.choices = await all('SELECT id, text FROM choices WHERE question_id=?', [q.id]);
    }
  }
  res.render('take_test', { test, questions });
});

app.post('/tests/:id/submit', async (req, res) => {
  const testId = req.params.id;
  const { student_name, answers } = req.body;
  try {
    const st = await run('INSERT INTO students (name) VALUES (?)', [student_name]);
    const student_id = st.lastID;
    const sub = await run('INSERT INTO submissions (test_id, student_id, score) VALUES (?,?,?)', [testId, student_id, 0]);
    const submission_id = sub.lastID;
    let totalScore = 0;
    for (const qId in answers) {
      const ans = answers[qId];
      const q = await get('SELECT * FROM questions WHERE id=?', [qId]);
      if (!q) continue;
      if (q.type === 'mcq') {
        const choice = await get('SELECT * FROM choices WHERE id=?', [ans]);
        const points = choice && choice.is_correct ? (choice.points || 1) : 0;
        await run('INSERT INTO answers (submission_id, question_id, choice_id, points_awarded) VALUES (?,?,?,?)', [submission_id, qId, ans, points]);
        totalScore += points;
      } else {
        await run('INSERT INTO answers (submission_id, question_id, text_answer, points_awarded) VALUES (?,?,?,?)', [submission_id, qId, ans, 0]);
      }
    }
    await run('UPDATE submissions SET score=? WHERE id=?', [totalScore, submission_id]);
    res.redirect(`/submissions/${submission_id}`);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/submissions/:id', async (req, res) => {
  const id = req.params.id;
  const submission = await get('SELECT s.*, students.name AS student_name, tests.title AS test_title, teachers.name AS teacher_name FROM submissions s JOIN students ON s.student_id=students.id JOIN tests ON s.test_id=tests.id JOIN teachers ON tests.teacher_id=teachers.id WHERE s.id=?', [id]);
  const answers = await all('SELECT a.*, q.text AS question_text, c.text AS choice_text FROM answers a LEFT JOIN questions q ON a.question_id=q.id LEFT JOIN choices c ON a.choice_id=c.id WHERE a.submission_id=?', [id]);
  res.render('submission', { submission, answers });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
