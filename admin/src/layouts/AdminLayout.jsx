import React from 'react';
import { Outlet } from 'react-router-dom';
import { AdminSidebar } from '../components/AdminSidebar';
import { AdminPaymentNotifications } from '../components/AdminPaymentNotifications';

export function AdminLayout() {
  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-canvas">
      <AdminSidebar />
      <main className="flex-1 overflow-y-auto min-w-0">
        <AdminPaymentNotifications />
        <Outlet />
      </main>
    </div>
  );
}
