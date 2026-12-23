import * as DocumentPicker from 'expo-document-picker';

import type { Client, Project } from './api';
import { notify } from './confirm';

// Pick STL or 3MF files and upload them to a project. Returns the updated
// project, or null if nothing was uploaded.
export async function pickAndUploadModels(api: Client, projectId: string, onProgress: (x: number) => void): Promise<Project | null> {
  const res = await DocumentPicker.getDocumentAsync({
    // Phones (iPhone Files especially) don't know an STL type and grey the
    // files out when the picker asks for one, so allow any file and check
    // the name afterwards.
    type: '*/*',
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (res.canceled) return null;
  const files = res.assets.filter((a) => /\.(stl|3mf)$/i.test(a.name));
  if (!files.length) { notify('Not a model file', 'Pick a file that ends in .stl or .3mf.'); return null; }
  if (api.kind === 'local' && files.some((f) => /\.3mf$/i.test(f.name))) {
    notify('3MF needs your computer', 'Opening 3MF projects runs in Spoolink on your computer. Connect through it in Settings, or pick an STL file.');
    return null;
  }
  let project: Project | null = null;
  onProgress(0);
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const r = await api.uploadModel(projectId, { uri: f.uri, name: f.name, mimeType: f.mimeType, file: (f as any).file }, (x) => onProgress((i + x) / files.length));
    project = r.project;
  }
  onProgress(1);
  return project;
}
