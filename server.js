const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const cors = require('cors');
const helmet = require('helmet');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_jwt_key_smartedu_ai';

// Middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

// Multer setup for CSV uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/'),
    filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
});
const upload = multer({ storage });

// ============================================================
// DATABASE SETUP
// ============================================================
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) { console.error('Error opening database', err.message); return; }
    console.log('Connected to the SQLite database.');

    db.serialize(() => {
        // Users Table
        db.run(`CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('Student','Teacher','Parent','Admin')),
            student_id TEXT,
            verification_code TEXT,
            branch TEXT,
            year TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        // Students Table (CSV data)
        db.run(`CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            department TEXT NOT NULL,
            attendance REAL NOT NULL DEFAULT 0,
            city TEXT,
            semester TEXT,
            grade TEXT
        )`);

        // Student Profiles Table (Scoring Engine)
        db.run(`CREATE TABLE IF NOT EXISTS student_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER UNIQUE NOT NULL,
            cgpa REAL DEFAULT 0,
            marks_10 REAL DEFAULT 0,
            marks_12 REAL DEFAULT 0,
            technical_skills TEXT DEFAULT '[]',
            certifications TEXT DEFAULT '[]',
            projects TEXT DEFAULT '[]',
            extracurricular TEXT DEFAULT '[]',
            soft_skills TEXT DEFAULT '[]',
            linkedin_url TEXT DEFAULT '',
            nptel_certs TEXT DEFAULT '[]',
            placement_score REAL DEFAULT 0,
            academics_score REAL DEFAULT 0,
            technical_score REAL DEFAULT 0,
            extra_score REAL DEFAULT 0,
            soft_score REAL DEFAULT 0,
            is_placement_ready INTEGER DEFAULT 0,
            is_high_performer INTEGER DEFAULT 0,
            activity_streak INTEGER DEFAULT 0,
            last_active DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_updated DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(user_id) REFERENCES users(id)
        )`);

        // Notifications Table
        db.run(`CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            message TEXT NOT NULL,
            type TEXT DEFAULT 'info',
            is_read INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(user_id) REFERENCES users(id)
        )`);
    });
});

// ============================================================
// SCORING ENGINE
// ============================================================
function calculateScore(profile) {
    const cgpa = parseFloat(profile.cgpa) || 0;
    const marks10 = parseFloat(profile.marks_10) || 0;
    const marks12 = parseFloat(profile.marks_12) || 0;

    const skills = safeParseJSON(profile.technical_skills, []);
    const certs = safeParseJSON(profile.certifications, []);
    const nptel = safeParseJSON(profile.nptel_certs, []);
    const extra = safeParseJSON(profile.extracurricular, []);
    const soft = safeParseJSON(profile.soft_skills, []);
    const projects = safeParseJSON(profile.projects, []);

    // Academics (35%): CGPA out of 10, marks averaged
    const cgpaScore = Math.min(cgpa * 10, 100);
    const marksScore = (marks10 + marks12) / 2;
    const academicsRaw = (cgpaScore * 0.6) + (marksScore * 0.4);
    const academicsScore = Math.min(academicsRaw, 100);

    // Technical (30%): skills + certs + projects
    const skillScore = Math.min(skills.length * 8, 50);
    const certScore = Math.min((certs.length + nptel.length) * 10, 30);
    const projectScore = Math.min(projects.length * 10, 20);
    const technicalScore = Math.min(skillScore + certScore + projectScore, 100);

    // Extra-curricular (20%)
    const extraScore = Math.min(extra.length * 15, 100);

    // Soft skills (15%)
    const softScore = Math.min(soft.length * 15, 100);

    // Weighted total
    const total = (academicsScore * 0.35) + (technicalScore * 0.30) + (extraScore * 0.20) + (softScore * 0.15);
    const finalScore = Math.round(Math.min(total, 100) * 10) / 10;

    return {
        placement_score: finalScore,
        academics_score: Math.round(academicsScore * 10) / 10,
        technical_score: Math.round(technicalScore * 10) / 10,
        extra_score: Math.round(extraScore * 10) / 10,
        soft_score: Math.round(softScore * 10) / 10,
        is_placement_ready: finalScore >= 65 ? 1 : 0,
        is_high_performer: finalScore >= 85 ? 1 : 0
    };
}

// AI Skill Gap Analysis
const IN_DEMAND_SKILLS = ['Python', 'JavaScript', 'React', 'Node.js', 'SQL', 'Machine Learning', 'Data Analysis', 'Git', 'Docker', 'AWS', 'Java', 'C++', 'Communication', 'Leadership'];

function getSkillGapAlerts(profile) {
    const skills = safeParseJSON(profile.technical_skills, []).map(s => s.toLowerCase());
    const soft = safeParseJSON(profile.soft_skills, []).map(s => s.toLowerCase());
    const all = [...skills, ...soft];

    const missing = IN_DEMAND_SKILLS.filter(s => !all.includes(s.toLowerCase()));
    const suggestions = missing.slice(0, 3).map(skill => ({
        skill,
        message: `Add "${skill}" to boost your technical score by ~5-8 pts`
    }));

    return suggestions;
}

function safeParseJSON(str, fallback) {
    try { return JSON.parse(str || '[]') || fallback; }
    catch { return fallback; }
}

// ============================================================
// JWT MIDDLEWARE
// ============================================================
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Access denied. No token provided.' });
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ error: 'Invalid token.' });
        req.user = user;
        next();
    });
};

const requireRole = (...roles) => (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Access denied.' });
    next();
};

// ============================================================
// AUTH ROUTES
// ============================================================

app.post('/api/auth/register', async (req, res) => {
    const { name, email, password, role, studentId, verificationCode, branch, year } = req.body;
    const validRoles = ['Student', 'Teacher', 'Parent', 'Admin'];
    if (!name || !email || !password || !role) return res.status(400).json({ error: 'Please provide all required fields.' });
    if (!validRoles.includes(role)) return res.status(400).json({ error: 'Invalid role.' });

    try {
        const passwordHash = await bcrypt.hash(password, 10);
        const sql = `INSERT INTO users (name, email, password_hash, role, student_id, verification_code, branch, year) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
        db.run(sql, [name, email, passwordHash, role, studentId || null, verificationCode || null, branch || null, year || null], function(err) {
            if (err) {
                if (err.message.includes('UNIQUE constraint failed')) return res.status(400).json({ error: 'Email already exists.' });
                return res.status(500).json({ error: 'Failed to create user: ' + err.message });
            }
            const userId = this.lastID;
            // Create empty profile for students
            if (role === 'Student') {
                db.run(`INSERT OR IGNORE INTO student_profiles (user_id) VALUES (?)`, [userId]);
            }
            res.status(201).json({ message: 'User created successfully', userId });
        });
    } catch (error) {
        res.status(500).json({ error: 'Server error' });
    }
});

app.post('/api/auth/login', (req, res) => {
    const { email, password, role, studentId, verificationCode } = req.body;
    if (!email || !password || !role) return res.status(400).json({ error: 'Please provide email, password, and role.' });

    db.get(`SELECT * FROM users WHERE email = ? AND role = ?`, [email, role], async (err, user) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!user) return res.status(400).json({ error: 'Invalid email or role.' });

        const validPassword = await bcrypt.compare(password, user.password_hash);
        if (!validPassword) return res.status(400).json({ error: 'Invalid password.' });

        if (role === 'Student' || role === 'Parent') {
            if (user.student_id !== studentId) return res.status(400).json({ error: 'Invalid Student ID.' });
            if (user.verification_code !== verificationCode) return res.status(400).json({ error: 'Invalid Verification Code.' });
        }

        // Update activity streak for students
        if (role === 'Student') {
            db.run(`UPDATE student_profiles SET activity_streak = activity_streak + 1, last_active = CURRENT_TIMESTAMP WHERE user_id = ?`, [user.id]);
        }

        const token = jwt.sign({ id: user.id, role: user.role, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ message: 'Logged in successfully', token, user: { id: user.id, name: user.name, role: user.role, email: user.email, branch: user.branch, year: user.year } });
    });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
    db.get(`SELECT id, name, email, role, student_id, branch, year, created_at FROM users WHERE id = ?`, [req.user.id], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'User not found' });
        res.json({ user });
    });
});

// ============================================================
// STUDENT PROFILE ROUTES
// ============================================================

app.get('/api/profile', authenticateToken, (req, res) => {
    db.get(`SELECT sp.*, u.name, u.email, u.branch, u.year, u.student_id 
            FROM student_profiles sp 
            JOIN users u ON sp.user_id = u.id 
            WHERE sp.user_id = ?`, [req.user.id], (err, profile) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!profile) return res.status(404).json({ error: 'Profile not found' });

        // Parse JSON fields
        ['technical_skills','certifications','projects','extracurricular','soft_skills','nptel_certs'].forEach(f => {
            profile[f] = safeParseJSON(profile[f], []);
        });
        res.json({ profile });
    });
});

app.put('/api/profile', authenticateToken, requireRole('Student'), (req, res) => {
    const { cgpa, marks_10, marks_12, technical_skills, certifications, projects, extracurricular, soft_skills, linkedin_url, nptel_certs } = req.body;

    const profileData = {
        cgpa: parseFloat(cgpa) || 0,
        marks_10: parseFloat(marks_10) || 0,
        marks_12: parseFloat(marks_12) || 0,
        technical_skills: JSON.stringify(technical_skills || []),
        certifications: JSON.stringify(certifications || []),
        projects: JSON.stringify(projects || []),
        extracurricular: JSON.stringify(extracurricular || []),
        soft_skills: JSON.stringify(soft_skills || []),
        linkedin_url: linkedin_url || '',
        nptel_certs: JSON.stringify(nptel_certs || [])
    };

    const scores = calculateScore(profileData);
    const gapAlerts = getSkillGapAlerts(profileData);

    db.run(`INSERT INTO student_profiles (user_id, cgpa, marks_10, marks_12, technical_skills, certifications, projects, extracurricular, soft_skills, linkedin_url, nptel_certs, placement_score, academics_score, technical_score, extra_score, soft_score, is_placement_ready, is_high_performer, last_updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(user_id) DO UPDATE SET
            cgpa=excluded.cgpa, marks_10=excluded.marks_10, marks_12=excluded.marks_12,
            technical_skills=excluded.technical_skills, certifications=excluded.certifications,
            projects=excluded.projects, extracurricular=excluded.extracurricular,
            soft_skills=excluded.soft_skills, linkedin_url=excluded.linkedin_url,
            nptel_certs=excluded.nptel_certs, placement_score=excluded.placement_score,
            academics_score=excluded.academics_score, technical_score=excluded.technical_score,
            extra_score=excluded.extra_score, soft_score=excluded.soft_score,
            is_placement_ready=excluded.is_placement_ready, is_high_performer=excluded.is_high_performer,
            last_updated=CURRENT_TIMESTAMP`,
        [req.user.id, profileData.cgpa, profileData.marks_10, profileData.marks_12,
         profileData.technical_skills, profileData.certifications, profileData.projects,
         profileData.extracurricular, profileData.soft_skills, profileData.linkedin_url,
         profileData.nptel_certs, scores.placement_score, scores.academics_score,
         scores.technical_score, scores.extra_score, scores.soft_score,
         scores.is_placement_ready, scores.is_high_performer],
        (err) => {
            if (err) return res.status(500).json({ error: 'Failed to save profile: ' + err.message });
            res.json({ message: 'Profile saved', scores, gapAlerts });
        }
    );
});

// ============================================================
// ADMIN / TEACHER ROUTES
// ============================================================

app.get('/api/admin/profiles', authenticateToken, requireRole('Admin', 'Teacher'), (req, res) => {
    const { sort = 'placement_score', order = 'DESC', branch, year, minScore, maxScore } = req.query;

    let where = `WHERE u.role = 'Student'`;
    const params = [];
    if (branch) { where += ` AND u.branch = ?`; params.push(branch); }
    if (year) { where += ` AND u.year = ?`; params.push(year); }
    if (minScore) { where += ` AND sp.placement_score >= ?`; params.push(minScore); }
    if (maxScore) { where += ` AND sp.placement_score <= ?`; params.push(maxScore); }

    const validSorts = ['placement_score','name','branch','year','academics_score','technical_score'];
    const sortCol = validSorts.includes(sort) ? sort : 'placement_score';
    const sortOrder = order === 'ASC' ? 'ASC' : 'DESC';

    db.all(`SELECT u.id, u.name, u.email, u.branch, u.year, u.student_id, u.created_at,
                   sp.cgpa, sp.placement_score, sp.academics_score, sp.technical_score, sp.extra_score, sp.soft_score,
                   sp.technical_skills, sp.certifications, sp.extracurricular, sp.soft_skills, sp.projects,
                   sp.is_placement_ready, sp.is_high_performer, sp.activity_streak, sp.last_active
            FROM users u LEFT JOIN student_profiles sp ON u.id = sp.user_id
            ${where}
            ORDER BY ${sortCol === 'name' || sortCol === 'branch' || sortCol === 'year' ? 'u.' : 'sp.'}${sortCol} ${sortOrder}`,
        params, (err, rows) => {
            if (err) return res.status(500).json({ error: 'Database error: ' + err.message });
            rows.forEach(r => {
                ['technical_skills','certifications','extracurricular','soft_skills','projects'].forEach(f => {
                    r[f] = safeParseJSON(r[f], []);
                });
            });
            res.json({ profiles: rows, total: rows.length });
        });
});

app.get('/api/admin/analytics', authenticateToken, requireRole('Admin', 'Teacher'), (req, res) => {
    db.all(`SELECT sp.*, u.branch, u.year FROM student_profiles sp JOIN users u ON sp.user_id = u.id`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!rows.length) return res.json({ totalStudents: 0, avgScore: 0, placementReady: 0, highPerformers: 0, branchStats: {}, scoreDistribution: [] });

        const total = rows.length;
        const avgScore = rows.reduce((s, r) => s + (r.placement_score || 0), 0) / total;
        const placementReady = rows.filter(r => r.is_placement_ready).length;
        const highPerformers = rows.filter(r => r.is_high_performer).length;

        const branchStats = {};
        rows.forEach(r => {
            const b = r.branch || 'Unknown';
            if (!branchStats[b]) branchStats[b] = { count: 0, totalScore: 0 };
            branchStats[b].count++;
            branchStats[b].totalScore += r.placement_score || 0;
        });

        const scoreDistribution = [
            { range: '0-40', count: rows.filter(r => r.placement_score < 40).length },
            { range: '40-65', count: rows.filter(r => r.placement_score >= 40 && r.placement_score < 65).length },
            { range: '65-85', count: rows.filter(r => r.placement_score >= 65 && r.placement_score < 85).length },
            { range: '85-100', count: rows.filter(r => r.placement_score >= 85).length }
        ];

        res.json({ totalStudents: total, avgScore: Math.round(avgScore * 10) / 10, placementReady, highPerformers, branchStats, scoreDistribution });
    });
});

app.get('/api/admin/benchmarks', authenticateToken, (req, res) => {
    db.get(`SELECT AVG(placement_score) as avgScore, AVG(academics_score) as avgAcademics,
                   AVG(technical_score) as avgTechnical, AVG(extra_score) as avgExtra, AVG(soft_score) as avgSoft
            FROM student_profiles`, [], (err, row) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json({ benchmarks: row });
    });
});

app.post('/api/admin/notify', authenticateToken, requireRole('Admin', 'Teacher'), (req, res) => {
    const { studentIds, message, type } = req.body;
    if (!studentIds || !message) return res.status(400).json({ error: 'Missing required fields' });

    const stmt = db.prepare(`INSERT INTO notifications (user_id, message, type) VALUES (?, ?, ?)`);
    studentIds.forEach(id => stmt.run([id, message, type || 'info']));
    stmt.finalize();
    res.json({ message: `Notification sent to ${studentIds.length} students.` });
});

app.get('/api/notifications', authenticateToken, (req, res) => {
    db.all(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`, [req.user.id], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json({ notifications: rows });
    });
});

app.put('/api/notifications/read', authenticateToken, (req, res) => {
    db.run(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`, [req.user.id], (err) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json({ message: 'All notifications marked as read' });
    });
});

// ============================================================
// CSV DATA ROUTES (existing)
// ============================================================

app.post('/api/data/upload', authenticateToken, requireRole('Teacher', 'Admin'), upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const results = [];
    fs.createReadStream(req.file.path)
        .pipe(csv())
        .on('data', (data) => results.push(data))
        .on('end', () => {
            if (!results.length) return res.status(400).json({ error: 'CSV file is empty.' });

            db.serialize(() => {
                db.run('DELETE FROM students');
                const stmt = db.prepare('INSERT INTO students (name, department, attendance, city, semester, grade) VALUES (?, ?, ?, ?, ?, ?)');
                let count = 0;
                results.forEach(row => {
                    const r = {};
                    for (const key in row) r[key.trim().toLowerCase()] = row[key];
                    const name = r['name'] || `Student ${count+1}`;
                    const department = r['department'] || 'N/A';
                    const attendance = parseFloat((r['attendance'] || '0').replace('%', '')) || 0;
                    if (name && department) { stmt.run([name, department, attendance, r['city']||'N/A', r['semester']||'N/A', r['grade']||'N/A']); count++; }
                });
                stmt.finalize();
                fs.unlinkSync(req.file.path);
                res.json({ message: `Successfully processed ${count} records.` });
            });
        });
});

app.get('/api/data/students', authenticateToken, (req, res) => {
    db.all('SELECT * FROM students', [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json({ students: rows });
    });
});

app.get('/api/data/stats', authenticateToken, (req, res) => {
    db.all('SELECT * FROM students', [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (!rows.length) return res.json({ totalStudents: 0, avgAttendance: 0, highRisk: 0, lowRisk: 0, departmentStats: {} });

        const totalStudents = rows.length;
        const avgAttendance = rows.reduce((s, r) => s + r.attendance, 0) / totalStudents;
        const highRisk = rows.filter(r => r.attendance < 50).length;
        const lowRisk = rows.filter(r => r.attendance >= 75).length;
        const departmentStats = {};
        rows.forEach(r => {
            if (!departmentStats[r.department]) departmentStats[r.department] = { count: 0, totalAttendance: 0 };
            departmentStats[r.department].count++;
            departmentStats[r.department].totalAttendance += r.attendance;
        });
        res.json({ totalStudents, avgAttendance, highRisk, lowRisk, departmentStats });
    });
});

// Start Server
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});