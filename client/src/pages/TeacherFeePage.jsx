import PortalQuote from '../components/PortalQuote';
import FeeLedger from '../components/FeeLedger';
import Navbar from '../components/Navbar';
import TeacherSidebar from '../components/TeacherSidebar';
import MobileHeader from '../components/MobileHeader';

export default function TeacherFeePage({ admin = false }) {
  if (admin) return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />
      <main className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6"><FeeLedger admin /></main>
    </div>
  );
  return (
    <div className="min-h-screen bg-slate-50 flex w-full max-w-full overflow-x-hidden">
      {/* Sidebar Navigation */}
      <TeacherSidebar />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 teacher-content max-w-full">
        {/* Mobile Header */}
        <MobileHeader />

        {/* Desktop Top Header */}
        <header className="bg-white sticky top-0 z-30 w-full border-b border-slate-200 shadow-sm hidden lg:flex justify-between items-center px-6 h-16">
          <h2 className="text-lg font-bold text-slate-800">Fee Management</h2>
          <PortalQuote />
          
        </header>

        {/* Content Canvas */}
        <main className="portal-content flex-1 p-4 sm:p-6 space-y-6 min-w-0">
          <FeeLedger />
        </main>
      </div>
    </div>
  );
}
