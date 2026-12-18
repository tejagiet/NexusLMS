import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileText,
  Layers,
  Lock,
  Moon,
  Scale,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trophy,
  Users
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { syncNativeStatusBar } from './api';
import { usePageSeo } from './seo';

const HIERARCHY_CHAIN = [
  'GIET Polytechnic College',
  'Department',
  'Branch',
  'Academic Year',
  'Year of Study',
  'Semester',
  'Section'
];

const HERO_PREVIEWS = [
  {
    id: 'student',
    label: 'Student View',
    context: '24295-AI-001 · Semester 3 · Section A',
    badge: 'PIN Verified',
    footer: 'Student PINs encode joined year, college code, branch, and serial with locked official names',
    rows: [
      {
        icon: BookOpen,
        title: 'Video Lectures & Daily Learning',
        detail: '94% unique watched intervals verified via HTTP 206 stream',
        pill: 'Completed',
        verified: false
      },
      {
        icon: ClipboardCheck,
        title: 'Handwritten Physical Notebook',
        detail: 'Submitted in class · Approved or rejected for rewrite without marks',
        pill: 'Faculty Verified',
        verified: true
      },
      {
        icon: FileText,
        title: 'Study Materials & PDF Notes',
        detail: 'In-app PDF document viewer synced with Google Drive',
        pill: 'Synced',
        verified: false
      },
      {
        icon: Trophy,
        title: 'Competition Rank Snapshot',
        detail: 'Tie-aware RANK() across Section, Branch & Department cohorts',
        pill: '#1 Standing',
        verified: true
      }
    ]
  },
  {
    id: 'faculty',
    label: 'Faculty Register',
    context: 'Section Workspace · 17 Tabs',
    badge: 'Subject Authority',
    footer: 'Theory and Practical grading stays scoped to mapped subject faculty',
    rows: [
      {
        icon: ClipboardCheck,
        title: 'Bulk Physical Verification',
        detail: 'Verify or reject handwritten submissions across a section PIN roster',
        pill: 'Live Register',
        verified: true
      },
      {
        icon: Scale,
        title: 'Weighted Marks (20 / 20 / 20 / 40)',
        detail: 'Assignments · Practicals · Internal · Exam with null protection',
        pill: '100% Rule',
        verified: false
      },
      {
        icon: Users,
        title: 'Class Teacher Oversight',
        detail: 'Manage attendance rosters, section notices, and daily compliance',
        pill: 'Roster Mapped',
        verified: false
      },
      {
        icon: Layers,
        title: 'Course Studio & Media',
        detail: 'Auto-detected video durations and Drive PDF study materials',
        pill: 'Published',
        verified: true
      }
    ]
  },
  {
    id: 'executive',
    label: 'HOD & Principal',
    context: 'Institutional Control · 7 Portals',
    badge: 'Audit Ready',
    footer: 'Published mark corrections route through formal HOD approval',
    rows: [
      {
        icon: Building2,
        title: 'Department Comparison Matrix',
        detail: 'Track completion rates and notebook verification across all branches',
        pill: 'Live Postgres',
        verified: true
      },
      {
        icon: ShieldCheck,
        title: 'Result Correction Queue',
        detail: 'Approve or audit post-publication mark revisions with full history',
        pill: 'Verified Flow',
        verified: true
      },
      {
        icon: Award,
        title: 'Cohort Standings & Exports',
        detail: 'Generate consolidated CSV & A4 PDF academic registers instantly',
        pill: 'Export Ready',
        verified: false
      },
      {
        icon: Smartphone,
        title: 'Academic Notice Dispatch',
        detail: 'Push real-time alerts straight to student & faculty Android apps',
        pill: 'Instant Push',
        verified: false
      }
    ]
  }
] as const;

const WORKFLOW_CARDS = [
  {
    icon: Building2,
    tag: 'Centralized Explorer',
    title: '17-Tab Section Workspace',
    body: 'Persist department, branch, semester and section context across Overview, Students, Faculty, Subjects, Courses, Evaluation Registers, Marks and Reports.',
    featured: true
  },
  {
    icon: ClipboardCheck,
    tag: 'Physical Notebooks',
    title: 'Handwritten Verification Register',
    body: 'Students prepare physical handwritten notebooks while faculty verify submissions individually or in bulk—approving verified notes or rejecting for rewrite without marks.',
    featured: true
  },
  {
    icon: Users,
    tag: 'Role Governance',
    title: 'Class Teacher & Subject Faculty',
    body: 'Class Teachers manage rosters and section oversight while Theory and Practical subject faculty retain exclusive grading authority for their subjects.',
    featured: false
  },
  {
    icon: Scale,
    tag: 'Marks Engine',
    title: 'Weighted Schemes & Corrections',
    body: 'Configure weighted schemes (e.g. 20 / 20 / 20 / 40 = 100%), safeguard incomplete marks from silent zeros, and route published edits through HOD approval.',
    featured: false
  },
  {
    icon: Trophy,
    tag: 'Identity & Security',
    title: 'Structured PINs, Auto IDs & 2FA',
    body: 'Parse student PINs (24295-AI-001), auto-generate role Employee IDs (GIET-LEC-001), encrypt user records with AES-256-GCM, and protect staff with Google Authenticator.',
    featured: false
  },
  {
    icon: BookOpen,
    tag: 'Media & Campus Desk',
    title: 'Private Streaming & Contact Inbox',
    body: 'HTTP 206 Byte-Range video playback, in-app Drive PDF notes, and direct Contact & Support mails routed into the Administration inbox.',
    featured: false
  }
];

const PORTAL_ROLES = [
  {
    role: 'Students',
    badge: 'PIN Roster',
    points: ['My Results & Consolidated Ranks', 'Daily Video & PDF Notes Viewer', 'Physical Notebook Remarks & Direct Support']
  },
  {
    role: 'Lecturers & Class Teachers',
    badge: 'My Classes & Subjects',
    points: ['Spreadsheet Evaluation & Marks Registers', 'Individual & Bulk Physical Verification', 'Google Authenticator 2FA & Section Reports']
  },
  {
    role: 'Laboratory Technicians',
    badge: 'Practical Labs',
    points: ['Section-Mapped Practical Observations', 'Physical Lab Notebook Receipt Logging', 'Strict Faculty-Only Grading Boundary']
  },
  {
    role: 'HOD, VP & Principal',
    badge: 'Executive Oversight',
    points: ['Department Comparison Analytics', 'Approved Result Correction Queue', 'Administration Contact Mails & CSV/PDF Exports']
  }
];

export function Landing() {
  const [dark, setDark] = useState(() => localStorage.getItem('nexus-theme') === 'dark');
  const [activeTab, setActiveTab] = useState<(typeof HERO_PREVIEWS)[number]['id']>('student');

  usePageSeo({
    title: 'NEXUS LMS — GIET Polytechnic College | Academic & Learning Platform',
    description:
      'NEXUS LMS unifies courses, private video lectures, handwritten notebook verification, evaluation marks, and cohort rankings for GIET Polytechnic College.',
    path: '/'
  });

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('nexus-theme', dark ? 'dark' : 'light');
    syncNativeStatusBar(dark ? 'DARK' : 'LIGHT');
  }, [dark]);

  const currentPreview = HERO_PREVIEWS.find(item => item.id === activeTab) ?? HERO_PREVIEWS[0];

  return (
    <div className="landing-page landing-v2">
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <img src="/nexus-logo.png" alt="NEXUS LMS" width={40} height={40} />
            </span>
            <div>
              <strong>
                NEXUS<span> LMS</span>
              </strong>
              <small>GIET Polytechnic College</small>
            </div>
          </Link>

          <nav className="landing-links landing-v2-navpill" aria-label="Landing sections">
            <a href="#architecture">Hierarchy</a>
            <a href="#workflows">Capabilities</a>
            <a href="#portals">Portals</a>
            <Link to="/contact">Contact</Link>
          </nav>

          <div className="landing-nav-actions">
            <Link className="secondary landing-nav-app-btn" to="/download-apk" aria-label="Download Android App">
              <Smartphone size={15} />
              <span className="landing-nav-app-full">Android App</span>
              <span className="landing-nav-app-short">APK</span>
            </Link>
            <button
              type="button"
              className="icon"
              aria-label={dark ? 'Use light theme' : 'Use dark theme'}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <Link className="primary" to="/login">
              Sign in <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="landing-hero landing-v2-hero">
          <div className="landing-v2-gridbg" aria-hidden="true" />
          <div className="landing-container landing-hero-grid landing-v2-hero-grid">
            <div className="landing-hero-copy">
              <span className="landing-pill landing-v2-badge">
                <span className="landing-v2-pulse" aria-hidden="true" />
                <ShieldCheck size={14} /> GIET Polytechnic College · Institutional Platform
              </span>

              <h1 className="landing-v2-title">
                Unified Campus Teaching,{' '}
                <span className="landing-v2-gradient-text">Physical Notebook Verification</span> &amp; Evaluation Engine.
              </h1>

              <p className="landing-lead landing-v2-lead">
                NEXUS LMS unifies departments, branches, semesters, and sections inside a single live academic workspace—pairing
                private video streaming and PDF notes with handwritten notebook verification and weighted cohort rankings.
              </p>

              <div className="landing-cta-row">
                <Link className="landing-cta-primary" to="/login">
                  Open Academic Portal <ArrowRight size={17} />
                </Link>
                <Link className="landing-cta-secondary" to="/download-apk">
                  <Download size={16} /> Download Android APK
                </Link>
                <a className="landing-v2-text-cta" href="#workflows">
                  Explore capabilities <ChevronRight size={15} />
                </a>
              </div>

              <div className="landing-metrics landing-v2-metrics">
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

            <aside className="landing-preview" aria-label="Interactive workspace preview">
              <div className="landing-preview-card landing-v2-showcase">
                <div className="landing-v2-showcase-bar">
                  <div className="landing-v2-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <div className="landing-v2-tab-switch" role="tablist" aria-label="Preview portal mode">
                    {HERO_PREVIEWS.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === item.id}
                        className={activeTab === item.id ? 'active' : ''}
                        onClick={() => setActiveTab(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="landing-preview-head landing-v2-showcase-head">
                  <div>
                    <span className="eyebrow">
                      <Sparkles size={11} /> Workspace Preview
                    </span>
                    <strong>{currentPreview.context}</strong>
                  </div>
                  <span className="pill verified-pill">{currentPreview.badge}</span>
                </div>

                <div className="landing-preview-steps">
                  {currentPreview.rows.map(({ icon: Icon, title, detail, pill, verified }) => (
                    <div key={title} className="landing-step-row landing-v2-step-row">
                      <span className="landing-v2-step-icon">
                        <Icon size={16} />
                      </span>
                      <div className="landing-v2-step-copy">
                        <strong>{title}</strong>
                        <small>{detail}</small>
                      </div>
                      <span className={verified ? 'pill verified-pill' : 'pill'}>{pill}</span>
                    </div>
                  ))}
                </div>

                <div className="landing-preview-foot landing-v2-showcase-foot">
                  <span>
                    <Lock size={13} /> {currentPreview.footer}
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        <section id="architecture" className="landing-hierarchy landing-v2-hierarchy">
          <div className="landing-container">
            <div className="landing-section-head landing-v2-section-head">
              <span className="eyebrow">Institutional Architecture</span>
              <h2>One hierarchical source of truth from College to Section</h2>
              <p>Every student PIN, course target, notebook register, and mark entry inherits structured institutional context.</p>
            </div>
            <div className="landing-chain landing-v2-chain" aria-label="Academic hierarchy">
              {HIERARCHY_CHAIN.map((node, index) => (
                <div key={node} className="landing-chain-item">
                  <div className="landing-chain-node landing-v2-chain-node">
                    <small>0{index + 1}</small>
                    <strong>{node}</strong>
                  </div>
                  {index < HIERARCHY_CHAIN.length - 1 && <ChevronRight size={16} className="landing-chain-arrow" />}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="workflows" className="landing-section">
          <div className="landing-container">
            <div className="landing-section-head landing-v2-section-head">
              <span className="eyebrow">Core Capabilities</span>
              <h2>Engineered for real diploma academic workflows</h2>
              <p>Every register, mark calculation, and monitoring dashboard queries live Neon PostgreSQL records.</p>
            </div>
            <div className="landing-feature-grid landing-v2-bento">
              {WORKFLOW_CARDS.map(({ icon: Icon, tag, title, body, featured }) => (
                <article
                  key={title}
                  className={featured ? 'landing-feature-card landing-v2-bento-featured' : 'landing-feature-card landing-v2-bento-card'}
                >
                  <div className="landing-v2-card-top">
                    <span className="landing-feature-icon">
                      <Icon size={20} />
                    </span>
                    <span className="eyebrow">{tag}</span>
                  </div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="portals" className="landing-portals landing-v2-portals">
          <div className="landing-container">
            <div className="landing-section-head landing-section-head-light">
              <span className="eyebrow">Seven Institutional Portals</span>
              <h2>Tailored workspaces for every role on campus</h2>
              <p>Switch cleanly between institutional oversight, teaching registers, lab work, and student progress.</p>
            </div>
            <div className="landing-portal-grid">
              {PORTAL_ROLES.map(item => (
                <article key={item.role} className="landing-portal-card landing-v2-portal-card">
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
          <div className="landing-container landing-cta-banner landing-v2-cta-banner">
            <div className="landing-v2-cta-copy">
              <span className="eyebrow">Ready to continue</span>
              <h2>Access your GIET Polytechnic academic workspace</h2>
              <p>Sign in with your institutional email, student PIN, or faculty employee ID—or install the Android app.</p>
            </div>
            <div className="landing-v2-cta-actions">
              <Link className="hero-button" to="/login">
                <Award size={17} /> Enter NEXUS Portal <ArrowRight size={16} />
              </Link>
              <Link className="landing-v2-ghost-cta" to="/download-apk">
                <Download size={16} /> Get Android APK
              </Link>
              <Link className="landing-v2-ghost-cta" to="/contact">
                <ShieldCheck size={16} /> Contact Support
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
            <span>· GIET Polytechnic College · nexusgpoly.in</span>
          </div>
          <div className="inline" style={{ flexWrap: 'wrap', gap: 16 }}>
            <Link className="text-link" to="/login">Portal Sign in</Link>
            <Link className="text-link" to="/download-apk">Android App (.apk)</Link>
            <Link className="text-link" to="/contact">Contact &amp; Support</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
