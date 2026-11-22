using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace Allegro
{
    /// <summary>
    /// 零 NuGet 原生调起 Windows Hello（WinRT UserConsentVerifier COM 互操作，兼容 .NET Framework 4.8）。
    /// </summary>
    internal static class WindowsHello
    {
        private const string RuntimeClass = "Windows.Security.Credentials.UI.UserConsentVerifier";
        private static readonly Guid IidStatics = new Guid("AF4F3F91-564C-4DDC-B8B5-973447627C65");
        private static readonly Guid IidInterop = new Guid("39E050C3-4E74-441A-8DC0-B81104DF949C");
        private static readonly Guid IidAsyncAvail = new Guid("DDD384F3-D818-5D83-AB4B-32119C28587C");
        private static readonly Guid IidAsyncVerify = new Guid("FD596FFD-2318-558F-9DBE-D21DF43764A5");

        [DllImport("combase.dll", ExactSpelling = true)]
        private static extern int RoInitialize(int initType);

        [DllImport("combase.dll", ExactSpelling = true)]
        private static extern int RoGetActivationFactory(IntPtr activatableClassId, [In] ref Guid iid, out IntPtr factory);

        [DllImport("combase.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern int WindowsCreateString(string sourceString, int length, out IntPtr hstring);

        [DllImport("combase.dll", ExactSpelling = true)]
        private static extern int WindowsDeleteString(IntPtr hstring);

        [ComImport]
        [Guid("AF4F3F91-564C-4DDC-B8B5-973447627C65")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IUserConsentVerifierStatics
        {
            // IInspectable
            [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
            [PreserveSig] int GetRuntimeClassName(out IntPtr className);
            [PreserveSig] int GetTrustLevel(out int trustLevel);
            // IUserConsentVerifierStatics
            [PreserveSig] int CheckAvailabilityAsync(out IntPtr operation);
            [PreserveSig] int RequestVerificationAsync(IntPtr message, out IntPtr operation);
        }

        [ComImport]
        [Guid("39E050C3-4E74-441A-8DC0-B81104DF949C")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IUserConsentVerifierInterop
        {
            // IInspectable
            [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
            [PreserveSig] int GetRuntimeClassName(out IntPtr className);
            [PreserveSig] int GetTrustLevel(out int trustLevel);
            // IUserConsentVerifierInterop
            [PreserveSig] int RequestVerificationForWindowAsync(IntPtr appWindow, IntPtr message, [In] ref Guid riid, out IntPtr asyncOperation);
        }

        [ComImport]
        [Guid("00000036-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAsyncInfo
        {
            // IInspectable
            [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
            [PreserveSig] int GetRuntimeClassName(out IntPtr className);
            [PreserveSig] int GetTrustLevel(out int trustLevel);
            // IAsyncInfo
            [PreserveSig] int get_Id(out uint id);
            [PreserveSig] int get_Status(out int status);
            [PreserveSig] int get_ErrorCode(out int errorCode);
            [PreserveSig] int Cancel();
            [PreserveSig] int Close();
        }

        [ComImport]
        [Guid("DDD384F3-D818-5D83-AB4B-32119C28587C")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAsyncOpAvailability
        {
            // IInspectable
            [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
            [PreserveSig] int GetRuntimeClassName(out IntPtr className);
            [PreserveSig] int GetTrustLevel(out int trustLevel);
            // IAsyncOperation<UserConsentVerifierAvailability>
            [PreserveSig] int put_Completed(IntPtr handler);
            [PreserveSig] int get_Completed(out IntPtr handler);
            [PreserveSig] int GetResults(out int results);
        }

        [ComImport]
        [Guid("FD596FFD-2318-558F-9DBE-D21DF43764A5")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAsyncOpVerification
        {
            // IInspectable
            [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
            [PreserveSig] int GetRuntimeClassName(out IntPtr className);
            [PreserveSig] int GetTrustLevel(out int trustLevel);
            // IAsyncOperation<UserConsentVerificationResult>
            [PreserveSig] int put_Completed(IntPtr handler);
            [PreserveSig] int get_Completed(out IntPtr handler);
            [PreserveSig] int GetResults(out int results);
        }

        private static void EnsureRoInit()
        {
            // RO_INIT_MULTITHREADED = 1; 忽略 S_FALSE (1) 与 RPC_E_CHANGED_MODE
            try { RoInitialize(1); } catch (Exception) { }
        }

        private static IntPtr MakeHString(string s)
        {
            string val = s ?? "";
            IntPtr h = IntPtr.Zero;
            int hr = WindowsCreateString(val, val.Length, out h);
            if (hr < 0) { Marshal.ThrowExceptionForHR(hr); }
            return h;
        }

        private static bool WaitAsyncInfo(IAsyncInfo info, int timeoutMs, int stepMs)
        {
            int waited = 0;
            while (waited < timeoutMs)
            {
                int status = 0;
                int hr = info.get_Status(out status);
                if (hr < 0) { return false; }
                // 0 = Started, 1 = Completed, 2 = Canceled, 3 = Error
                if (status == 1) { return true; }
                if (status == 2 || status == 3) { return false; }
                Thread.Sleep(stepMs);
                waited += stepMs;
            }
            try { info.Cancel(); } catch (Exception) { }
            return false;
        }

        public static bool IsAvailable()
        {
            IntPtr hClass = IntPtr.Zero;
            IntPtr pFactory = IntPtr.Zero;
            IntPtr pOp = IntPtr.Zero;
            object factoryObj = null;
            object opObj = null;
            try
            {
                EnsureRoInit();
                hClass = MakeHString(RuntimeClass);
                Guid iid = IidStatics;
                int hr = RoGetActivationFactory(hClass, ref iid, out pFactory);
                if (hr < 0 || pFactory == IntPtr.Zero) { return false; }

                factoryObj = Marshal.GetObjectForIUnknown(pFactory);
                IUserConsentVerifierStatics statics = factoryObj as IUserConsentVerifierStatics;
                if (statics == null) { return false; }

                hr = statics.CheckAvailabilityAsync(out pOp);
                if (hr < 0 || pOp == IntPtr.Zero) { return false; }

                opObj = Marshal.GetObjectForIUnknown(pOp);
                IAsyncInfo info = opObj as IAsyncInfo;
                IAsyncOpAvailability op = opObj as IAsyncOpAvailability;
                if (info == null || op == null) { return false; }

                if (!WaitAsyncInfo(info, 5000, 20)) { return false; }
                int avail = -1;
                hr = op.GetResults(out avail);
                try { info.Close(); } catch (Exception) { }
                // UserConsentVerifierAvailability.Available == 0
                return hr >= 0 && avail == 0;
            }
            catch (Exception)
            {
                return false;
            }
            finally
            {
                if (opObj != null) { try { Marshal.FinalReleaseComObject(opObj); } catch (Exception) { } }
                if (pOp != IntPtr.Zero) { Marshal.Release(pOp); }
                if (factoryObj != null) { try { Marshal.FinalReleaseComObject(factoryObj); } catch (Exception) { } }
                if (pFactory != IntPtr.Zero) { Marshal.Release(pFactory); }
                if (hClass != IntPtr.Zero) { WindowsDeleteString(hClass); }
            }
        }

        public static bool RequestVerification(IntPtr hwnd, string message)
        {
            IntPtr hClass = IntPtr.Zero;
            IntPtr hMsg = IntPtr.Zero;
            IntPtr pFactory = IntPtr.Zero;
            IntPtr pOp = IntPtr.Zero;
            object factoryObj = null;
            object opObj = null;
            try
            {
                EnsureRoInit();
                hClass = MakeHString(RuntimeClass);
                hMsg = MakeHString(string.IsNullOrEmpty(message) ? "验证身份以解锁 Whisper" : message);

                if (hwnd != IntPtr.Zero)
                {
                    Guid iidInterop = IidInterop;
                    int hrInterop = RoGetActivationFactory(hClass, ref iidInterop, out pFactory);
                    if (hrInterop >= 0 && pFactory != IntPtr.Zero)
                    {
                        factoryObj = Marshal.GetObjectForIUnknown(pFactory);
                        IUserConsentVerifierInterop interop = factoryObj as IUserConsentVerifierInterop;
                        if (interop != null)
                        {
                            Guid iidRes = IidAsyncVerify;
                            int hrCall = interop.RequestVerificationForWindowAsync(hwnd, hMsg, ref iidRes, out pOp);
                            if (hrCall < 0) { pOp = IntPtr.Zero; }
                        }
                    }
                }

                if (pOp == IntPtr.Zero)
                {
                    if (factoryObj != null) { try { Marshal.FinalReleaseComObject(factoryObj); } catch (Exception) { } factoryObj = null; }
                    if (pFactory != IntPtr.Zero) { Marshal.Release(pFactory); pFactory = IntPtr.Zero; }
                    Guid iidStat = IidStatics;
                    int hrStat = RoGetActivationFactory(hClass, ref iidStat, out pFactory);
                    if (hrStat < 0 || pFactory == IntPtr.Zero) { return false; }
                    factoryObj = Marshal.GetObjectForIUnknown(pFactory);
                    IUserConsentVerifierStatics statics = factoryObj as IUserConsentVerifierStatics;
                    if (statics == null) { return false; }
                    int hrReq = statics.RequestVerificationAsync(hMsg, out pOp);
                    if (hrReq < 0) { return false; }
                }

                if (pOp == IntPtr.Zero) { return false; }
                opObj = Marshal.GetObjectForIUnknown(pOp);
                IAsyncInfo info = opObj as IAsyncInfo;
                IAsyncOpVerification op = opObj as IAsyncOpVerification;
                if (info == null || op == null) { return false; }

                if (!WaitAsyncInfo(info, 60000, 35)) { return false; }
                int res = -1;
                int hrRes = op.GetResults(out res);
                try { info.Close(); } catch (Exception) { }
                // UserConsentVerificationResult.Verified == 0
                return hrRes >= 0 && res == 0;
            }
            catch (Exception)
            {
                return false;
            }
            finally
            {
                if (opObj != null) { try { Marshal.FinalReleaseComObject(opObj); } catch (Exception) { } }
                if (pOp != IntPtr.Zero) { Marshal.Release(pOp); }
                if (factoryObj != null) { try { Marshal.FinalReleaseComObject(factoryObj); } catch (Exception) { } }
                if (pFactory != IntPtr.Zero) { Marshal.Release(pFactory); }
                if (hMsg != IntPtr.Zero) { WindowsDeleteString(hMsg); }
                if (hClass != IntPtr.Zero) { WindowsDeleteString(hClass); }
            }
        }
    }
}
