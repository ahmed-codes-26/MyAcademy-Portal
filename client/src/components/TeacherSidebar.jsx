import ChangePassword from './ChangePassword';
import profileImage from '../utils/profileImage';
import logoUrl from '../assets/logo.svg';
import { useState, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { LayoutDashboard, CalendarCheck, CreditCard, BarChart3, FileText, LogOut, MessageSquare, PanelLeft, X } from 'lucide-react';
import { isSidebarCollapsed, setSidebarCollapsed } from '../utils/sidebarState';

export default function TeacherSidebar() {
  const { admin, logout } = useAuth();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false); // Mobile drawer
  const [collapsed, setCollapsed] = useState(isSidebarCollapsed); // Laptop/desktop panel

  useEffect(() => {
    const handleToggle = () => setIsOpen((prev) => !prev);
    const handleClose = () => setIsOpen(false);

    window.addEventListener('toggle-sidebar', handleToggle);
    window.addEventListener('close-sidebar', handleClose);

    return () => {
      window.removeEventListener('toggle-sidebar', handleToggle);
      window.removeEventListener('close-sidebar', handleClose);
    };
  }, []);

  const toggleCollapsed = () => {
    setSidebarCollapsed(!collapsed);
    setCollapsed(!collapsed);
  };

  const handleLogout = async () => {
    if (await logout()) navigate('/login');
  };

  const navItems = [
    { to: '/teacher/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/teacher/attendance', label: 'Attendance', icon: CalendarCheck },
    ...(admin?.canRecordFees ? [{ to: '/teacher/fee', label: 'Fee', icon: CreditCard }] : []),
    { to: '/teacher/stats', label: 'Attendance Stats', icon: BarChart3 },
    { to: '/teacher/notes', label: 'Notes', icon: FileText },
    { to: '/teacher/test-notes', label: 'Test notes', icon: FileText },
    { to: '/teacher/whatsapp', label: 'WhatsApp Setup', icon: MessageSquare },
  ];

  const initials = admin?.name
    ?.split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'TR';

  return (
    <>
      {/* Background Overlay for mobile drawer */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-40 lg:hidden backdrop-blur-[2px] transition-opacity duration-300"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Outside the panel so it stays reachable while the panel is hidden. */}
      <button
        type="button"
        className="teacher-sidebar-toggle hidden lg:flex fixed z-[51] w-8 h-8 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
        onClick={toggleCollapsed}
        aria-controls="teacher-sidebar"
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        <PanelLeft className="w-[18px] h-[18px]" aria-hidden="true" />
      </button>

      <aside id="teacher-sidebar" className={`teacher-sidebar fixed left-0 top-0 h-screen w-[260px] bg-white border-r border-slate-200 shadow-sm flex flex-col overflow-y-auto py-6 z-50 transition-transform duration-300 ease-in-out lg:translate-x-0 ${
        isOpen ? 'translate-x-0' : '-translate-x-full'
      }`}>
        {/* Brand Header */}
        <div className="px-6 mb-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full overflow-hidden shrink-0 shadow-xs border border-slate-200/80 bg-white flex items-center justify-center p-0.5">
              <img
                src={logoUrl}
              width={42}
                height={42}
                alt="MyAcademy Logo"
                className="w-full h-full object-cover rounded-full"
              />
            </div>
            <div>
              <h1 className="font-sans text-xl font-bold text-slate-900 tracking-tight">
                My<span className="text-amber-500">Academy</span>
              </h1>
              <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Instructor Panel</p>
            </div>
          </div>
          <button
            type="button"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors"
            onClick={() => setIsOpen(false)}
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.label}
                to={item.to}
                onClick={() => setIsOpen(false)} // Close sidebar on link click (mobile)
                className={({ isActive }) =>
                  `flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-amber-50 text-amber-600 border-r-4 border-amber-500 font-semibold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`
                }
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Footer Profile Box */}
        <div className="px-4 mt-auto space-y-3">
          <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200 shadow-sm">
            {admin?.profilePicture ? (
              <img
                src={profileImage(admin.profilePicture, 40)}
                width={40}
                height={40}
                alt={admin.name}
                className="w-10 h-10 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center">
                <span className="text-sm font-bold text-amber-700">{initials}</span>
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 truncate">{admin?.name}</p>
              <p className="text-[10px] text-slate-500 truncate">{admin?.batchName || 'Instructor'}</p>
            </div>
          </div>

          <ChangePassword />
          <button
            onClick={handleLogout}
            className="flex items-center justify-center gap-2 w-full px-4 py-2 text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-slate-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>
    </>
  );
}
