import { useState, useEffect, useCallback } from 'react';
import Skeleton from '../components/Skeleton';
import DashboardSkeleton from '../components/DashboardSkeleton';
import { useToast } from '../context/toast';
import ActivityLog from '../components/ActivityLog';
import Navbar from '../components/Navbar';
import PasswordRequestCard from '../components/PasswordRequestCard';
import UserTable from '../components/UserTable';
import StudentForm from '../components/StudentForm';
import TeacherForm from '../components/TeacherForm';
import ConfirmDialog from '../components/ConfirmDialog';
import api from '../api/axios';
import { Plus, KeyRound, Users, GraduationCap, BookOpen } from 'lucide-react';

export default function DashboardPage() {
  const [showActivity, setShowActivity] = useState(false);
  const [query, setQuery] = useState('');
  // View toggle
  const [activeView, setActiveView] = useState('students');

  // Data
  const [passwordRequests, setPasswordRequests] = useState([]);
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);

  // Loading states
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [loadingData, setLoadingData] = useState(true);

  // Modal states
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [showTeacherForm, setShowTeacherForm] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [replacement, setReplacement] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const toast = useToast();

  // ---------- Data Fetching ----------

  const fetchPasswordRequests = useCallback(async () => {
    try {
      const res = await api.getPages('/admin/password-requests');
      setPasswordRequests(res.data);
    } catch {
      toast.error('Failed to load password requests.');
    } finally {
      setLoadingRequests(false);
    }
  }, [toast]);

  const fetchStudents = useCallback(async () => {
    try {
      const res = await api.getPages('/students');
      setStudents(res.data);
    } catch {
      toast.error('Failed to load students.');
    }
  }, [toast]);

  const fetchTeachers = useCallback(async () => {
    try {
      const res = await api.getPages('/teachers');
      setTeachers(res.data);
    } catch {
      toast.error('Failed to load teachers.');
    }
  }, [toast]);

  useEffect(() => {
    fetchPasswordRequests();
    Promise.all([fetchStudents(), fetchTeachers()]).finally(() =>
      setLoadingData(false)
    );
  }, [fetchPasswordRequests, fetchStudents, fetchTeachers]);

  // ---------- Password Requests ----------

  useEffect(() => {
    window.addEventListener('focus', fetchPasswordRequests);
    return () => window.removeEventListener('focus', fetchPasswordRequests);
  }, [fetchPasswordRequests]);

  const handleRequest = async (id, action, payload = {}) => {
    const res = await api.put('/admin/password-requests/' + id + '/' + action, payload);
    if (res.data.emailStatus === 'unconfirmed') toast.warning(res.data.message, 12000);
    else toast.success(res.data.message);
    setPasswordRequests(current => current.map(item => item._id === id
      ? { ...item, emailStatus: res.data.emailStatus, status: action === 'reject' ? 'rejected' : 'resolved' } : item));
    fetchPasswordRequests();
  };

  // ---------- Student CRUD ----------

  const handleCreateStudent = async (data) => {
    try {
      const config = data instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {};
      await api.post('/students', data, config);
      toast.success('Student added successfully!');
      fetchStudents();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create student.');
      throw err;
    }
  };

  const handleUpdateStudent = async (data) => {
    try {
      const config = data instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {};
      await api.put(`/students/${editingStudent._id}`, data, config);
      toast.success('Student updated successfully!');
      fetchStudents();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update student.');
      throw err;
    }
  };

  // ---------- Teacher CRUD ----------

  const handleCreateTeacher = async (data) => {
    try {
      await api.post('/teachers', data);
      toast.success('Teacher added successfully!');
      fetchTeachers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create teacher.');
      throw err;
    }
  };

  const handleUpdateTeacher = async (data) => {
    try {
      await api.put(`/teachers/${editingTeacher._id}`, data);
      toast.success('Teacher updated successfully!');
      fetchTeachers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update teacher.');
      throw err;
    }
  };

  const activating = statusTarget?.item.active === false;
  const statusAction = activating ? 'Reactivate' : 'Deactivate';
  const rosterCount = statusTarget?.type === 'teacher' && !activating
    ? students.filter(student => student.active !== false && student.assignedTeacher?._id === statusTarget.item._id).length : 0;
  const replacements = teachers.filter(t => t.active !== false && t._id !== statusTarget?.item._id);
  const closeStatus = () => { setStatusTarget(null); setReplacement(''); };
  const handleStatus = async () => {
    const { type, item } = statusTarget;
    try {
      const res = await api.patch('/' + type + 's/' + item._id + '/status', {
        active: activating, replacementTeacher: replacement || undefined,
      });
      toast.success(res.data.message);
      await Promise.all([fetchStudents(), fetchTeachers()]);
      closeStatus();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not change account status.');
      fetchStudents();
      fetchTeachers();
    }
  };
  const search = query.trim().toLowerCase();
  const matches = row => (statusFilter === 'all' || (statusFilter === 'active') === (row.active !== false)) &&
    (!search || [row.name, row.rollNumber, row.email, row.batchName, row.assignedTeacher?.name,
      row.assignedTeacher?.batchName, row.studentClass && 'Class ' + row.studentClass]
      .some(value => value && value.toLowerCase().includes(search)));
  const selectList = (view, status) => {
    setActiveView(view);
    setStatusFilter(status);
    setQuery('');
  };
  const statusColumn = {
    key: 'active', label: 'Status',
    render: row => row.active === false
      ? <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-1 text-xs font-semibold">Inactive</span>
      : <span className="rounded-full bg-emerald-50 text-emerald-800 px-2 py-1 text-xs font-semibold">Active</span>,
  };

  // ---------- Table Columns ----------

  const studentColumns = [
    { key: '#', label: '#', render: (_, index, srNo) => srNo || index + 1 },
    { key: 'rollNumber', label: 'Roll Number' },
    { key: 'name', label: 'Name' },
    {
      key: 'studentClass',
      label: 'Class',
      render: (row) => `Class ${row.studentClass}`,
    },
    {
      key: 'assignedTeacher',
      label: 'Teacher',
      render: (row) => row.assignedTeacher?.name || '—',
    },
    {
      key: 'fees',
      label: 'Fees',
      render: (row) => `PKR ${row.fees?.toLocaleString('en-PK')}`,
    },
    { key: 'phone', label: 'Phone' },
    statusColumn,
  ];

  const teacherColumns = [
    { key: '#', label: '#', render: (_, index, srNo) => srNo || index + 1 },
    { key: 'name', label: 'Name' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    statusColumn,
    { key: 'batchName', label: 'Batch' },
    { key: 'subjects', label: 'Subjects', render: row => <span className="block max-w-52 whitespace-normal">{row.subjects?.join(', ') || 'All subjects'}</span> },
    { key: 'canRecordFees', label: 'Payments', render: row => row.canRecordFees ? 'Can record' : 'No access' },
  ];

  const pendingRequests = passwordRequests.filter((r) => r.status === 'pending');

  if (loadingData || loadingRequests) {
    return <DashboardSkeleton variant="admin" />;
  }

  return (
    <div className="min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden">
      <Navbar />

      <main className="dashboard-content max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 w-full">
        {/* Page Header */}
        <div className="mb-6 flex flex-wrap gap-3 items-center justify-between">
          <div>
          <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">Manage your academy from one place</p>
          </div>
          <button className="rounded-lg border border-slate-300 bg-white hover:bg-amber-50 px-4 py-2 text-sm font-semibold"
            onClick={() => setShowActivity(!showActivity)}>
            {showActivity ? 'Back to management' : 'Activity log'}
          </button>
        </div>

        {showActivity ? <ActivityLog /> : <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Active students', students.filter(s => s.active !== false).length, () => selectList('students', 'active')],
              ['Active teachers', teachers.filter(t => t.active !== false).length, () => selectList('teachers', 'active')],
              ['Inactive accounts', [...students, ...teachers].filter(u => u.active === false).length,
                () => selectList(students.some(s => s.active === false) ? 'students' : 'teachers', 'inactive')],
              ['Pending requests', pendingRequests.length,
                () => document.getElementById('password-requests-heading')?.scrollIntoView({ block: 'center' })],
            ].map(([label, count, onClick]) => (
              <button key={label} onClick={onClick}
                className="text-left rounded-xl bg-white border border-slate-200 hover:border-amber-500 p-4 shadow-sm">
                <span className="text-sm text-slate-600">{label}</span>
                <span className="block text-2xl font-bold text-slate-900">{count}</span>
              </button>
            ))}
          </div>
          {/* ---------- User Management Column ---------- */}
          <section aria-label="User management" className="min-w-0">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              {/* Header with toggle */}
              <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-slate-50/50">
                <div className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-amber-600 shrink-0" />
                  <h2 className="text-base font-semibold text-slate-900">User Management</h2>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
                  {/* Toggle */}
                  <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 shrink-0">
                    <button
                      id="toggle-students-btn"
                      onClick={() => selectList('students', statusFilter)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                        activeView === 'students'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                      Students
                    </button>
                    <button
                      id="toggle-teachers-btn"
                      onClick={() => selectList('teachers', statusFilter)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                        activeView === 'teachers'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      Teachers
                    </button>
                  </div>

                  <select aria-label="Filter by account status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">
                    <option value="all">All accounts</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                  {/* Add button */}
                  <button
                    id="add-user-btn"
                    onClick={() => {
                      if (activeView === 'students') {
                        setEditingStudent(null);
                        setShowStudentForm(true);
                      } else {
                        setEditingTeacher(null);
                        setShowTeacherForm(true);
                      }
                    }}
                    className="flex items-center justify-center gap-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition-colors shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Add {activeView === 'students' ? 'Student' : 'Teacher'}</span>
                  </button>
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3">
                <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                  aria-label="Search accounts" placeholder={activeView === 'students'
                    ? 'Search by name, roll number, class or teacher' : 'Search by name, email or batch'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              {/* Table */}
              {activeView === 'students' ? (
                <UserTable
                  columns={studentColumns}
                  data={students.filter(matches)}
                  loading={loadingData}
                  onEdit={(row) => {
                    setEditingStudent(row);
                    setShowStudentForm(true);
                  }}
                  onStatus={(row) =>
                    setStatusTarget({ type: 'student', item: row })
                  }
                />
              ) : (
                <UserTable
                  columns={teacherColumns}
                  data={teachers.filter(matches)}
                  loading={loadingData}
                  onEdit={(row) => {
                    setEditingTeacher(row);
                    setShowTeacherForm(true);
                  }}
                  onStatus={(row) =>
                    setStatusTarget({ type: 'teacher', item: row })
                  }
                />
              )}
            </div>
          </section>

          {/* ---------- Password Requests ---------- */}
          <section aria-labelledby="password-requests-heading" className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6">
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-amber-600 shrink-0" />
                <h2 id="password-requests-heading" className="text-base font-semibold text-slate-900">Password Requests</h2>
              </div>
              <button type="button" onClick={fetchPasswordRequests} className="ml-auto text-sm font-medium text-slate-600 hover:underline">Refresh</button>
              {pendingRequests.length > 0 && (
                <span className="bg-amber-100 text-amber-700 text-xs font-bold px-2.5 py-1 rounded-full shrink-0">
                  {pendingRequests.length} pending
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {loadingRequests ? (
                [...Array(3)].map((_, i) => (
                  <div key={i} className="bg-white rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center gap-3">
                      <Skeleton className="w-10 h-10 rounded-lg shrink-0" />
                      <div className="flex-1 space-y-2 min-w-0">
                        <Skeleton className="h-4 w-32 max-w-full" />
                        <Skeleton className="h-3 w-24 max-w-full" />
                      </div>
                    </div>
                  </div>
                ))
              ) : pendingRequests.length === 0 ? (
                <div className="md:col-span-2 xl:col-span-3 bg-slate-50 rounded-xl border border-slate-200 p-5 text-center">
                  <div className="w-12 h-12 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-3">
                    <KeyRound className="w-6 h-6 text-emerald-500" />
                  </div>
                  <p className="text-sm font-medium text-slate-600">All clear!</p>
                  <p className="text-xs text-slate-400 mt-1">No pending password requests</p>
                </div>
              ) : (
                pendingRequests.map((req) => (
                  <PasswordRequestCard
                    key={req._id + ':' + (req.studentEmail || '')}
                    request={req}
                    onAction={handleRequest}
                  />
                ))
              )}
            </div>
            {passwordRequests.length > pendingRequests.length && (
              <details className="mt-4 border-t border-slate-200 pt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-slate-700">Request history ({passwordRequests.length - pendingRequests.length})</summary>
                <ul className="divide-y divide-slate-100">
                  {passwordRequests.filter(item => item.status !== 'pending').map(item => (
                    <li key={item._id} className="py-3 flex flex-wrap gap-2 justify-between">
                      <span className="break-all">{item.accountName || item.identifier} · {item.role || 'Legacy'}</span>
                      <span className="capitalize text-slate-600">{item.status}{item.emailStatus && ' · Email ' + item.emailStatus} · {new Date(item.handledAt || item.updatedAt).toLocaleString('en-PK')}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

        </div>}
      </main>

      {/* ---------- Modals ---------- */}

      {showStudentForm && (
        <StudentForm
          student={editingStudent}
          teachers={teachers}
          onSubmit={editingStudent ? handleUpdateStudent : handleCreateStudent}
          onClose={() => {
            setShowStudentForm(false);
            setEditingStudent(null);
          }}
        />
      )}

      {showTeacherForm && (
        <TeacherForm
          teacher={editingTeacher}
          onSubmit={editingTeacher ? handleUpdateTeacher : handleCreateTeacher}
          onClose={() => {
            setShowTeacherForm(false);
            setEditingTeacher(null);
          }}
        />
      )}

      {statusTarget && (
        <ConfirmDialog
          title={statusAction + ' ' + statusTarget.type}
          message={statusAction + ' ' + statusTarget.item.name + '? ' + (activating
            ? 'They can sign in again. Previous sessions stay signed out.'
            : 'Access will end immediately. Existing records will be preserved.')}
          confirmLabel={statusAction}
          confirmDisabled={rosterCount > 0 && !replacement}
          onConfirm={handleStatus}
          onCancel={closeStatus}
        >
          {rosterCount > 0 && <div className="mt-3 text-sm text-slate-700">
            {replacements.length ? (
              <label>Reassign active students ({rosterCount}) to
                <select value={replacement} onChange={e => setReplacement(e.target.value)}
                  className="w-full mt-2 rounded-md border border-slate-300 p-2">
                  <option value="">Select teacher</option>
                  {replacements.map(t => <option key={t._id} value={t._id}>{t.name} · {t.batchName}</option>)}
                </select>
                <span className="block mt-2 text-xs">Registration numbers stay the same. Reactivating this teacher won’t move students back.</span>
              </label>
            ) : <p>Add or reactivate another teacher first to take over the {rosterCount} active students.</p>}
          </div>}
        </ConfirmDialog>
      )}
    </div>
  );
}
