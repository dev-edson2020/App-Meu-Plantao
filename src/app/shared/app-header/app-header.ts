
import { Component, Input, Output, EventEmitter } from '@angular/core';
import { LucideArrowLeft } from '@lucide/angular';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [LucideArrowLeft],
  templateUrl: './app-header.html',
  styleUrl: './app-header.scss',
})
export class AppHeaderComponent {
  @Input({ required: true }) title = '';
  @Input() home = false;
  @Input() canGoBack = false;
  @Output() goBack = new EventEmitter<void>();
}
