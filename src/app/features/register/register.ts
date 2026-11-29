import { ChangeDetectorRef, Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { AppState } from '../../core/app-state.service';
import { FormsModule } from '@angular/forms';
import { FieldErrorComponent } from '../../shared/field-error/field-error';
import { LucideCamera, LucideCheck, LucideImage, LucidePencil, LucideRefreshCw } from '@lucide/angular';
@Component({ selector: 'app-register', standalone: true, imports: [FormsModule, FieldErrorComponent, LucideCamera, LucideCheck, LucideImage, LucidePencil, LucideRefreshCw], templateUrl: './register.html', styleUrl: './register.scss' })
export class RegisterComponent {
 readonly vm = inject(AppState);
 readonly photoError = signal('');
 readonly cameraOpen = signal(false);
 readonly cameraError = signal('');
 readonly cameraLoading = signal(false);
 readonly cameraReady = signal(false);
 private facingMode: 'environment' | 'user' = 'environment';
 private cameraRequest = 0;
 private readonly cdr = inject(ChangeDetectorRef);
 private readonly destroyRef = inject(DestroyRef);
 private cameraStream: MediaStream | null = null;
 private destroyed = false;
 @ViewChild('cameraVideo') private cameraVideo?: ElementRef<HTMLVideoElement>;

 constructor() {
  document.addEventListener('visibilitychange', this.onVisibilityChange);
  this.destroyRef.onDestroy(() => {
   document.removeEventListener('visibilitychange', this.onVisibilityChange);
   this.destroyed = true;
   this.stopCamera();
  });
  if (!this.vm.photoPreviewUrl) void this.openCamera();
 }

 private readonly onVisibilityChange = (): void => {
  if (document.hidden) this.closeCamera();
  else if (!this.vm.photoPreviewUrl) void this.openCamera();
 };

 async openCamera(): Promise<void> {
  this.cameraError.set('');
  this.photoError.set('');

  if (!navigator.mediaDevices?.getUserMedia) {
   this.cameraError.set('Este navegador não disponibiliza acesso à câmera.');
   return;
  }

  this.stopCamera();
  const request = ++this.cameraRequest;
  this.cameraOpen.set(true);
  this.cameraLoading.set(true);
  this.cameraReady.set(false);

  try {
   let stream: MediaStream;
   try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: this.facingMode }, audio: false });
   } catch (error) {
    if (!this.isFacingModeUnsupported(error)) throw error;
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
   }

   if (this.destroyed || !this.cameraOpen() || request !== this.cameraRequest) {
    stream.getTracks().forEach(track => track.stop());
    return;
   }

   this.cameraStream = stream;
   this.cdr.detectChanges();
   const video = this.cameraVideo?.nativeElement;
   if (!video) throw new Error('O visualizador da câmera não ficou disponível.');
   video.srcObject = stream;
   await video.play();
   if (request === this.cameraRequest) this.cameraReady.set(true);
  } catch (error) {
   if (request !== this.cameraRequest || this.destroyed) return;
   this.stopCamera();
   this.cameraOpen.set(false);
   this.cameraError.set(this.cameraErrorMessage(error));
  } finally {
   if (request === this.cameraRequest) this.cameraLoading.set(false);
  }
 }

 async takePhoto(): Promise<void> {
  const video = this.cameraVideo?.nativeElement;
  if (!video || !video.videoWidth || !video.videoHeight) {
   this.cameraError.set('A câmera ainda está iniciando. Tente novamente em instantes.');
   return;
  }

  this.vm.captureCurrentAction();
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (!context) {
   this.cameraError.set('Não foi possível preparar a imagem capturada.');
   return;
  }

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) {
   this.cameraError.set('Não foi possível gerar o arquivo da fotografia.');
   return;
  }

  if (this.destroyed) return;
  this.vm.setPhotoFile(new File([blob], `registro-${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
  this.cdr.detectChanges();
  this.photoError.set('');
  this.cameraError.set('');
  this.closeCamera();
 }

 closeCamera(): void {
  ++this.cameraRequest;
  this.cameraOpen.set(false);
  this.cameraLoading.set(false);
  this.cameraReady.set(false);
  this.stopCamera();
 }

 async switchCamera(): Promise<void> {
  this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
  await this.openCamera();
 }

 photoChanged(event: Event): void {
  const input = event.target as HTMLInputElement;
  if (!input.files?.length) return;
  this.closeCamera();
  this.vm.handlePhoto(event);
  if (this.vm.selectedPhoto) this.photoError.set('');
 }

 removePhoto(galleryInput: HTMLInputElement): void {
  this.closeCamera();
  this.vm.clearPhoto(galleryInput);
  void this.openCamera();
 }

 async save(): Promise<void> {
  this.photoError.set('');
  if (!this.vm.capturedAt()) return;
  if (!this.vm.selectedPhoto) {
   this.photoError.set('Adicione uma fotografia para continuar.');
   return;
  }

  await this.vm.saveRecord();

  // Após salvar com sucesso, a foto e o horário capturados são limpos pelo serviço.
  // Volta à Home para mostrar o novo estado do atendimento, sem deixar a câmera vazia na tela.
  if (!this.vm.capturedAt() && !this.vm.selectedPhoto && !this.vm.photoPreviewUrl) {
   this.vm.go('home');
  }
 }

 private stopCamera(): void {
  if (this.cameraStream) {
   this.cameraStream.getTracks().forEach(track => track.stop());
   this.cameraStream = null;
  }
  const video = this.cameraVideo?.nativeElement;
  if (video) video.srcObject = null;
 }

 private isFacingModeUnsupported(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'TypeError';
 }

 private cameraErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Permissão para usar a câmera negada. Autorize a câmera nas configurações do navegador e tente novamente.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Nenhuma câmera foi encontrada neste dispositivo.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'A câmera está ocupada ou não pôde ser iniciada. Feche outros aplicativos que estejam usando a câmera e tente novamente.';
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') return 'Não foi encontrada uma câmera compatível com este modo.';
  return 'Não foi possível iniciar a câmera. Verifique a conexão da webcam e tente novamente.';
 }
}
