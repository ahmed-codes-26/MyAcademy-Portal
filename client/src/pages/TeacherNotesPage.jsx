import ConfirmDialog from '../components/ConfirmDialog';
import PortalQuote from '../components/PortalQuote';
import { useState, useEffect, useRef, useCallback } from 'react';
import TeacherSidebar from '../components/TeacherSidebar';
import MobileHeader from '../components/MobileHeader';
import api from '../api/axios';
import { useToast } from '../context/toast';
import { useAuth } from '../context/auth';
import { Upload, FileText, FileSpreadsheet, Presentation, File, Download, Loader2, AlertCircle, Trash2 } from 'lucide-react';

import subjects from '../../subjects.json';

export default function TeacherNotesPage() {
  const { admin } = useAuth();
  const [notes, setNotes] = useState([]);
  const [classes, setClasses] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [changingId, setChangingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState(null);
  
  // Upload Form State
  const [file, setFile] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [grade, setGrade] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef(null);
  const toast = useToast();
  const [deleteTarget, setDeleteTarget] = useState(null);

  const handleDownloadNote = async (note) => {
    setDownloadingId(note._id);
    try {
      const res = await api.get(`/notes/${note._id}/download`);
      const downloadUrl = res.data?.downloadUrl;
      if (!downloadUrl || new URL(downloadUrl).origin !== 'https://api.cloudinary.com') {
        throw new Error('Download URL not available.');
      }
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const ext = (note.fileType || 'pdf').toLowerCase();
      const rawName = note.displayName || `note_${note._id}`;
      const fileName = rawName.toLowerCase().endsWith(`.${ext}`)
        ? rawName
        : `${rawName}.${ext}`;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      console.error('Download note error:', err);
      toast.error('Failed to download study note.');
    } finally {
      setDownloadingId(null);
    }
  };

  const toggleArchive = async (note) => {
    setChangingId(note._id);
    try {
      const { data } = await api.patch('/notes/' + note._id + '/archive', { archived: !note.archived });
      setNotes(prev => prev.map(item => item._id === note._id ? { ...item, archived: data.archived } : item));
      toast.success(data.archived ? 'Note archived. Students can no longer see it.' : 'Note restored.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update the note.');
    } finally {
      setChangingId(null);
    }
  };

  const handleDeleteNote = async (noteId) => {
    try {
      await api.delete(`/notes/${noteId}`);
      toast.success('Note deleted successfully.');
      setDeleteTarget(null);
      setNotes((prev) => prev.filter((n) => n._id !== noteId));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete the study note.');
    }
  };

  const fetchNotes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getPages('/notes?includeArchived=true');
      setNotes(res.data);
    } catch {
      toast.error('Failed to load notes library.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchNotes();
    api.get('/notes/classes').then(({ data }) => setClasses(data.map(n => n + 'th')))
      .catch(() => toast.error('Could not load your classes. Reload to try again.'));
  }, [fetchNotes, toast]);

  // Handle file select
  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      const selectedFile = e.target.files[0];
      
      // Limit to 20MB
      if (!/\.pdf$/i.test(selectedFile.name)) return toast.error('Choose a PDF note.');
      if (selectedFile.size > 20 * 1024 * 1024) {
        toast.error('File size exceeds the 20MB limit.');
        return;
      }

      setFile(selectedFile);
      // Auto-populate displayName with file name minus extension
      const baseName = selectedFile.name.replace(/\.[^/.]+$/, '');
      setDisplayName(baseName);
    }
  };

  // Drag and Drop handlers
  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const selectedFile = e.dataTransfer.files[0];
      if (!/\.pdf$/i.test(selectedFile.name)) return toast.error('Choose a PDF note.');
      if (selectedFile.size > 20 * 1024 * 1024) {
        toast.error('File size exceeds the 20MB limit.');
        return;
      }
      setFile(selectedFile);
      const baseName = selectedFile.name.replace(/\.[^/.]+$/, '');
      setDisplayName(baseName);
    }
  };

  // Handle Note Submission
  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!file) {
      toast.error('Please select a file to upload.');
      return;
    }
    if (!displayName || !grade || !subject) {
      toast.error('Please fill in all required fields.');
      return;
    }

    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('displayName', displayName);
    formData.append('class', grade);
    formData.append('subject', subject);
    formData.append('description', description);

    try {
      const res = await api.post('/notes', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      toast.success('Note uploaded and shared successfully!');
      
      // Update state immediately without refresh
      setShowArchived(false);
      setNotes((prev) => [res.data, ...prev]);

      // Reset Form State
      setFile(null);
      setDisplayName('');
      setGrade('');
      setSubject('');
      setDescription('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to upload study note.');
    } finally {
      setUploading(false);
    }
  };

  // Group notes by "Subject - Class Grade"
  const getGroupedNotes = () => {
    const groups = {};
    notes.forEach((note) => {
      if (Boolean(note.archived) !== showArchived) return;
      const key = `${note.subject} - ${note.class} Grade`;
      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(note);
    });
    return groups;
  };

  // Map file extension to color & icon
  const getFileIconProps = (type) => {
    const cleanType = type.toLowerCase();
    if (cleanType === 'pdf') {
      return { icon: FileText, bg: 'bg-red-50', text: 'text-red-500', label: 'PDF' };
    }
    if (['doc', 'docx'].includes(cleanType)) {
      return { icon: File, bg: 'bg-blue-50', text: 'text-blue-500', label: 'DOCX' };
    }
    if (['ppt', 'pptx'].includes(cleanType)) {
      return { icon: Presentation, bg: 'bg-orange-50', text: 'text-orange-500', label: 'PPTX' };
    }
    if (['xls', 'xlsx', 'csv'].includes(cleanType)) {
      return { icon: FileSpreadsheet, bg: 'bg-emerald-50', text: 'text-emerald-500', label: 'SHEET' };
    }
    return { icon: File, bg: 'bg-slate-50', text: 'text-slate-500', label: type.toUpperCase() };
  };

  const groupedNotes = getGroupedNotes();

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
          <h2 className="text-lg font-bold text-slate-800">Study Notes Repository</h2>
          <PortalQuote />
        </header>

        {/* Content Canvas */}
        <main className="portal-content flex-1 p-4 sm:p-6 space-y-6 min-w-0">
          <div className="notes-upload-layout grid grid-cols-1 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.65fr)] gap-6">
            
            {/* Left Column: Note Upload Form (4/12 cols) */}
            <div className="notes-upload-panel min-w-0 flex flex-col">
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-6 flex flex-col h-fit">
                <div className="flex items-center gap-2 mb-6">
                  <Upload className="w-5 h-5 text-amber-500 shrink-0" />
                  <h3 className="text-lg font-bold text-slate-800">Upload New Note</h3>
                </div>

                <form onSubmit={handleUploadSubmit} className="space-y-4">
                  {classes?.length === 0 && (
                    <p className="text-sm text-slate-600">Uploads are available once an active student is assigned to your batch.</p>
                  )}
                  {/* Drag and Drop Zone */}
                  <div
                    onDragEnter={handleDrag}
                    onDragOver={handleDrag}
                    onDragLeave={handleDrag}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-lg p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                      dragActive
                        ? 'border-amber-500 bg-amber-50'
                        : 'border-slate-200 hover:bg-slate-50/50'
                    }`}
                  >
                    <Upload className={`w-8 h-8 mb-2 ${dragActive ? 'text-amber-500' : 'text-slate-400'}`} />
                    {file ? (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-slate-800 truncate max-w-[220px]">
                          {file.name}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          ({(file.size / 1024 / 1024).toFixed(2)} MB)
                        </p>
                      </div>
                    ) : (
                      <>
                        <p className="text-xs font-semibold text-slate-700">
                          Click to upload or drag & drop
                        </p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          PDF (max 20MB)
                        </p>
                      </>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={handleFileChange}
                      accept=".pdf,application/pdf"
                    />
                  </div>

                  {/* Note Title */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      File Name to Show
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Algorithms Lecture 1"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm placeholder:text-slate-400 focus:border-amber-500 focus:bg-white outline-none transition-colors"
                    />
                  </div>

                  {/* Class and Subject */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Class
                      </label>
                      <select
                        required
                        disabled={!classes?.length}
                        value={grade}
                        onChange={(e) => setGrade(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700 outline-none focus:border-amber-500 focus:bg-white transition-colors"
                      >
                        <option value="">Select...</option>
                        {classes?.map((c) => (
                          <option key={c} value={c}>{c} Grade</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Subject
                      </label>
                      <select
                        required
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700 outline-none focus:border-amber-500 focus:bg-white transition-colors"
                      >
                        <option value="">Select...</option>
                        {(admin?.subjects?.length ? admin.subjects : subjects).map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Description */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Description (Optional)
                    </label>
                    <textarea
                      placeholder="Brief details about the resource..."
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm placeholder:text-slate-400 focus:border-amber-500 focus:bg-white outline-none transition-colors resize-none"
                    />
                  </div>

                  {/* Submit Button */}
                  <div className="pt-3 border-t border-slate-100">
                    <button
                      type="submit"
                      disabled={uploading || !classes?.length}
                      className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-xs py-3 rounded-lg flex items-center justify-center gap-1.5 transition-all shadow-sm active:scale-95"
                    >
                      {uploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Uploading to Storage...
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          Upload Note
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* Right Column: Shared Notes Directory (8/12 cols) */}
            <div className="notes-repository min-w-0 flex flex-col gap-6">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 bg-slate-50">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
                  {showArchived ? 'My archived notes' : 'Shared notes'}
                </h3>
                <button type="button" onClick={() => setShowArchived(prev => !prev)}
                  className="text-xs font-semibold rounded-lg px-3 py-2 bg-white border border-slate-200 text-slate-700 hover:bg-amber-50">
                  {showArchived ? 'Back to shared notes' : 'My archive'}
                </button>
              </div>

              {loading ? (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-12 flex items-center justify-center gap-2 text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>Loading notes directory...</span>
                </div>
              ) : Object.keys(groupedNotes).length === 0 ? (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-10 text-center flex flex-col items-center gap-2">
                  <AlertCircle className="w-8 h-8 text-slate-300" />
                  <h4 className="font-bold text-slate-800">{showArchived ? 'No archived notes' : 'No shared notes'}</h4>
                  <p className="text-xs text-slate-400 max-w-sm">
                    {showArchived ? 'Notes you archive will appear here.' : 'Upload a file to share it with your students and other teachers.'}
                  </p>
                </div>
              ) : (
                Object.keys(groupedNotes).map((groupName) => (
                  <div key={groupName} className="space-y-3">
                    {/* Group Header */}
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 rounded-full bg-amber-500" />
                      <h4 className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                        {groupName}
                      </h4>
                      <div className="h-px bg-slate-200 flex-1" />
                    </div>

                    {/* Cards Grid */}
                    <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
                      {groupedNotes[groupName].map((note) => {
                        const iconProps = getFileIconProps(note.fileType);
                        const IconComponent = iconProps.icon;

                        return (
                          <div
                            key={note._id}
                            className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex items-start gap-4 hover:border-amber-500/50 transition-all group"
                          >
                            {/* File Type Color Indicator Icon */}
                            <div className={`w-10 h-10 rounded-lg ${iconProps.bg} ${iconProps.text} flex items-center justify-center shrink-0`}>
                              <IconComponent className="w-5 h-5" />
                            </div>

                            {/* Details */}
                            <div className="flex-1 min-w-0">
                              <h5 className="font-bold text-slate-800 truncate group-hover:text-amber-600 transition-colors leading-snug">
                                {note.displayName}
                              </h5>
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                Uploaded by: {note.uploadedBy?.name || 'Instructor'}
                              </p>
                              {note.description && (
                                <p className="text-[10px] text-slate-400 mt-1 line-clamp-1 italic">
                                  {note.description}
                                </p>
                              )}
                              <div className="flex items-center gap-2 mt-2">
                                <span className="text-[9px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded tracking-wide">
                                  {iconProps.label}
                                </span>
                                <span className="text-[9px] font-semibold text-slate-400">
                                  {note.fileSize}
                                </span>
                              </div>
                              {note.uploadedBy?._id === admin?._id && (
                                <button type="button" disabled={changingId !== null} onClick={() => toggleArchive(note)}
                                  className="mt-2 text-xs font-semibold text-amber-700 hover:underline disabled:opacity-50">
                                  {changingId === note._id ? 'Saving...' : note.archived ? 'Restore' : 'Archive'}
                                </button>
                              )}
                            </div>

                             {/* Actions Container */}
                             <div className="flex items-center gap-1 shrink-0">
                                {!note.archived && <button
                                  type="button"
                                  disabled={downloadingId === note._id}
                                  onClick={() => handleDownloadNote(note)}
                                  className="text-slate-400 hover:text-amber-500 p-2 rounded-full hover:bg-slate-50 transition-colors disabled:opacity-50"
                                  title="Download note"
                                >
                                  {downloadingId === note._id ? (
                                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                                  ) : (
                                    <Download className="w-4 h-4" />
                                  )}
                                </button>}

                               {/* Conditional Delete Trigger */}
                               {admin && note.uploadedBy && (note.uploadedBy._id === admin._id || note.uploadedBy === admin._id) && (
                                 <button
                                   type="button"
                                   onClick={() => setDeleteTarget(note)}
                                   className="text-slate-400 hover:text-rose-600 p-2 rounded-full hover:bg-slate-50 transition-colors"
                                   title="Delete note"
                                 >
                                   <Trash2 className="w-4 h-4" />
                                 </button>
                               )}
                             </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </main>
        {deleteTarget && <ConfirmDialog title="Delete study note?" message={`Delete “${deleteTarget.displayName || 'this study note'}”? The file will be permanently removed from storage.`} onCancel={() => setDeleteTarget(null)} onConfirm={() => handleDeleteNote(deleteTarget._id)} />}
      </div>
    </div>
  );
}
