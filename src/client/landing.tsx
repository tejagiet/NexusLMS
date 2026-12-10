import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Download,
  GraduationCap,
  Layers,
  Lock,
  Moon,
  Scale,
  ShieldCheck,
  Smartphone,
  Sun,
  Trophy,
  Users
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { syncNativeStatusBar } from './api';

const HIERARCHY_CHAIN = [
  'GIET Polytechnic College',
  'Department',
  'Branch',
  'Academic Year',
  'Year of Study',
  'Semester',
  'Section'
];

const WORKFLOW_CARDS = [
  {
    icon: Building2,
    tag: 'Centralized Explorer',
    title: '17-Tab Section Workspace',
    body: 'Persist department, branch, semester and section context across Overview, Students, Faculty, Subjects, Courses, Evaluation Registers, Marks and Reports.'
  },
  {
    icon: ClipboardCheck,
    tag: 'Physical Notebooks',
    title: 'Handwritten Verification Register',
    body: 'Students prepare physical handwritten notebooks while faculty verify submissions individually or in bulk—approving verified notes or rejecting for rewrite without marks.'
  },
  {
    icon: Users,
    tag: 'Role Governance',
    title: 'Class Teacher & Subject Faculty',
    body: 'Class Teachers manage rosters and section oversight while Theory and Practical subject faculty retain exclusive grading authority for their subjects.'
  },
  {
    icon: Scale,
    tag: 'Marks Engine',
    title: 'Weighted Schemes & Corrections',
    body: 'Configure weighted schemes (e.g. 20 / 20 / 20 / 40 = 100%), safeguard incomplete marks from silent zeros, and route published edits through HOD approval.'
  },
  {
    icon: Trophy,
    tag: 'Cohort Standings',
    title: 'Competition RANK() & Privacy',
    body: 'Calculate tie-aware ranks across Section, Class, Branch and Department cohorts with opt-in student leaderboards.'
  },
  {
    icon: BookOpen,
    tag: 'Media Delivery',
    title: 'Private Streaming & Progress',
    body: 'Signed Backblaze B2 & HTTP 206 Byte-Range video playback merges watched intervals reliably and links directly to daily learning requirements.'
  }
];

const PORTAL_ROLES = [
  {
    role: 'Students',
    badge: 'PIN Roster',
    points: ['My Results & Consolidated Ranks', 'Daily Video & Activity Checklist', 'Physical Notebook Remarks & Certificates']
  },
  {
    role: 'Lecturers & Class Teachers',
    badge: 'My Classes & Subjects',
    points: ['Spreadsheet Evaluation & Marks Registers', 'Individual & Bulk Physical Verification', 'Class Teacher Section Reports']
  },
  {
    role: 'Laboratory Technicians',
    badge: 'Practical Labs',
    points: ['Section-Mapped Practical Observations', 'Physical Lab Notebook Receipt Logging', 'Strict Faculty-Only Grading Boundary']
  },
  {
    role: 'HOD, VP & Principal',
    badge: 'Executive Oversight',
    points: ['Department Comparison Analytics', 'Approved Result Correction Queue', 'CSV & A4 PDF Academic Registers']
  }
];

export function Landing() {
  const [dark, setDark] = useState(() => localStorage.getItem('nexus-theme') === 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('nexus-theme', dark ? 'dark' : 'light');
    syncNativeStatusBar(dark ? 'DARK' : 'LIGHT');
  }, [dark]);

  return (
    <div className="landing-page">
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <div className="brand">
            <span className="brand-mark">
              <GraduationCap size={24} />
            </span>
            <div>
              <strong>
                NEXUS<span> LMS</span>
              </strong>
              <small>GIET Polytechnic College</small>
            </div>
          </div>

          <nav className="landing-links" aria-label="Landing sections">
            <a href="#architecture">Hierarchy</a>
            <a href="#workflows">Capabilities</a>
            <a href="#portals">Portals</a>
          </nav>

          <div className="landing-nav-actions">
            <Link className="secondary" to="/download-apk">
              <Smartphone size={16} /> Android App
            </Link>
            <button
              type="button"
              className="icon"
              aria-label={dark ? 'Use light theme' : 'Use dark theme'}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <Link className="primary" to="/login">
              Sign in <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-container landing-hero-grid">
            <div className="landing-hero-copy">
              <span className="landing-pill">
                <ShieldCheck size={14} /> GIET Polytechnic College · Academic Platform
              </span>
              <h1>
                Unified Campus Teaching, <span>Physical Notebook Verification</span> &amp; Evaluation Engine.
              </h1>
              <p className="landing-lead">
                NEXUS LMS connects departments, branches, semesters and sections into one academic workspace—combining private
                lecture streaming, handwritten physical notebook registers, weighted marks calculation and competition rankings.
              </p>

              <div className="landing-cta-row">
                <Link className="landing-cta-primary" to="/login">
                  Open Academic Portal <ArrowRight size={18} />
                </Link>
                <Link className="landing-cta-secondary" to="/download-apk">
                  <Download size={17} /> Download Android APK
                </Link>
                <a className="landing-cta-secondary" href="#workflows">
                  Explore Capabilities
                </a>
              </div>

              <div className="landing-metrics">
                <div>
                  <strong>7 Portals</strong>
                  <span>Role-scoped access</span>
                </div>
                <div>
                  <strong>17 Tabs</strong>
                  <span>Section workspace</span>
                </div>
                <div>
                  <strong>10 Statuses</strong>
                  <span>Notebook lifecycle</span>
                </div>
                <div>
                  <strong>RANK()</strong>
                  <span>Cohort engine</span>
                </div>
              </div>
            </div>

            <aside className="landing-preview" aria-label="Academic workspace preview">
              <div className="landing-preview-card">
                <div className="landing-preview-head">
                  <div>
                    <span className="eyebrow">Section Workspace Preview</span>
                    <strong>CME · Semester 3 · Section A</strong>
                  </div>
                  <span className="pill verified-pill">Active Context</span>
                </div>

                <div className="landing-preview-steps">
                  <div className="landing-step-row">
                    <span>
                      <BookOpen size={16} />
                    </span>
                    <div>
                      <strong>Video Lectures &amp; Daily Learning</strong>
                      <small>94% unique covered intervals verified</small>
                    </div>
                    <span className="pill">Completed</span>
                  </div>

                  <div className="landing-step-row">
                    <span>
                      <ClipboardCheck size={16} />
                    </span>
                    <div>
                      <strong>Handwritten Physical Notebook</strong>
                      <small>Approved &amp; Verified or Rejected for Rewrite</small>
                    </div>
                    <span className="pill verified-pill">Faculty Verified</span>
                  </div>

                  <div className="landing-step-row">
                    <span>
                      <Scale size={16} />
                    </span>
                    <div>
                      <strong>Weighted Marks (20 / 20 / 20 / 40)</strong>
                      <small>Assignments · Practicals · Internal · Exam</small>
                    </div>
                    <span className="pill">91.5%</span>
                  </div>

                  <div className="landing-step-row">
                    <span>
                      <Trophy size={16} />
                    </span>
                    <div>
                      <strong>Competition Rank Snapshot</strong>
                      <small>Section, Branch &amp; Department cohorts</small>
                    </div>
                    <span className="pill">#1 Standing</span>
                  </div>
                </div>

                <div className="landing-preview-foot">
                  <span>
                    <Lock size={14} /> Students cannot self-verify notebooks or alter PINs
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        <section id="architecture" className="landing-hierarchy">
          <div className="landing-container">
            <div className="landing-section-head">
              <span className="eyebrow">Institutional Architecture</span>
              <h2>One hierarchical source of truth from College to Section</h2>
            </div>
            <div className="landing-chain" aria-label="Academic hierarchy">
              {HIERARCHY_CHAIN.map((node, index) => (
                <div key={node} className="landing-chain-item">
                  <div className="landing-chain-node">
                    <small>Level {index + 1}</small>
                    <strong>{node}</strong>
                  </div>
                  {index < HIERARCHY_CHAIN.length - 1 && <ChevronRight size={18} className="landing-chain-arrow" />}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="workflows" className="landing-section">
          <div className="landing-container">
            <div className="landing-section-head">
              <span className="eyebrow">Core Capabilities</span>
              <h2>Engineered for real diploma academic workflows</h2>
              <p>Every register, mark calculation and monitoring dashboard queries live Neon PostgreSQL records.</p>
            </div>
            <div className="landing-feature-grid">
              {WORKFLOW_CARDS.map(({ icon: Icon, tag, title, body }) => (
                <article key={title} className="landing-feature-card">
                  <span className="landing-feature-icon">
                    <Icon size={20} />
                  </span>
                  <span className="eyebrow">{tag}</span>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="portals" className="landing-portals">
          <div className="landing-container">
            <div className="landing-section-head landing-section-head-light">
              <span className="eyebrow">Seven Institutional Portals</span>
              <h2>Tailored workspaces for every role on campus</h2>
              <p>Switch cleanly between institutional oversight, teaching registers, lab work and student progress.</p>
            </div>
            <div className="landing-portal-grid">
              {PORTAL_ROLES.map(item => (
                <article key={item.role} className="landing-portal-card">
                  <span className="landing-portal-badge">{item.badge}</span>
                  <h3>{item.role}</h3>
                  <ul>
                    {item.points.map(pt => (
                      <li key={pt}>
                        <CheckCircle2 size={15} /> <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-bottom-cta">
          <div className="landing-container landing-cta-banner">
            <div>
              <span className="eyebrow">Ready to continue</span>
              <h2>Access your GIET Polytechnic academic workspace</h2>
              <p>Sign in with your institutional email, student PIN, or faculty employee ID.</p>
            </div>
            <div className="row wrap">
              <Link className="hero-button" to="/login">
                <Award size={17} /> Enter NEXUS Portal <ArrowRight size={17} />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <div className="row">
            <Layers size={16} />
            <strong>NEXUS LMS</strong>
            <span>· GIET Polytechnic College</span>
          </div>
          <span>React · NestJS · Neon PostgreSQL · Backblaze B2</span>
        </div>
      </footer>
    </div>
  );
}
