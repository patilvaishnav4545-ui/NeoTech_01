# SmartEdu AI - Placement Readiness System

SmartEdu AI is a comprehensive placement readiness and student management system built with a robust Node.js/SQLite backend and a highly interactive vanilla web frontend. 

The system analyzes student profiles, technical skills, extra-curricular activities, and academic performance to compute a real-time **Placement Score**, helping students identify skill gaps and helping administrators shortlist placement-ready candidates.

## 🚀 Features

### 1. Advanced Scoring Engine
- Computes a weighted Placement Score out of 100 based on:
  - **Academics (35%)**: CGPA and 10th/12th marks.
  - **Technical Skills & Certifications (30%)**: Technical skills, NPTEL/Coursera certificates, and projects.
  - **Extra-curriculars (20%)**: Participation in hackathons, clubs, NSS, etc.
  - **Soft Skills (15%)**: Communication, leadership, and teamwork.
- Automatically assigns badges: **⭐ High Performer** (≥85) and **✅ Placement Ready** (≥65).

### 2. Student Experience
- **Live Profile Builder (`st_profile_builder.html`)**: Real-time form with instant auto-save and live score updates.
- **AI Skill Gap Alerts**: Identifies missing in-demand industry skills (e.g., Python, React, Docker) based on user input and provides instant suggestions to boost their score.
- **Score Dashboard (`score_dashboard.html`)**: Interactive radar and bar charts (powered by Chart.js) allowing students to compare their score against the **Batch Average**.
- **Resume Builder**: One-click feature to automatically format and print a resume based on profile data.

### 3. Administrator / Teacher Dashboard
- **Cohort Analytics (`admin_dashboard.html`)**: Visualize the entire batch's score distribution and branch analytics.
- **Filter & Sort**: Advanced table to sort students by overall score, academics, or technical skills.
- **Exports**: Export shortlisted student profiles to **CSV** or **PDF Reports** (via jsPDF & autoTable).
- **Notifications**: Push notification integration to send job alerts to selected students.
- **CSV Bulk Upload**: Upload legacy student attendance and grade data via CSV.

## 🛠️ Technology Stack
- **Frontend**: HTML5, CSS3 (Glassmorphism & Gradients), Vanilla JavaScript
- **Backend**: Node.js, Express.js
- **Database**: SQLite3
- **Authentication**: JWT (JSON Web Tokens), bcryptjs
- **Libraries**: Chart.js (Data Visualization), jsPDF (PDF Generation), Multer (File Uploads)

## 💻 How to Run Locally

1. **Install Dependencies**
   Make sure you have Node.js installed, then run:
   ```bash
   npm install
   ```
   *(If you are missing `package.json`, install dependencies manually: `npm install express sqlite3 bcryptjs jsonwebtoken multer cors helmet csv-parser`)*

2. **Start the Server**
   ```bash
   node server.js
   ```

3. **Access the App**
   Open your browser and navigate to:
   [http://localhost:3000/login.html](http://localhost:3000/login.html)

## 🔐 Role-Based Access
When creating a new account or logging in, select your role:
- **Admin / Teacher**: Full access to the analytics dashboard, student filtering, and report exporting.
- **Student**: Access to the profile builder, real-time score tracker, and peer benchmarking.
- **Parent**: (Legacy feature) Access to track their specific child's academic progress.
