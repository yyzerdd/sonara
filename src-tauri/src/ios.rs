//! Makes the web view behave like an app's screen instead of a page in Safari.

use std::ptr::NonNull;

use block2::RcBlock;
use objc2::{
    msg_send,
    runtime::AnyObject,
};
use objc2_foundation::{ns_string, NSNotification, NSNotificationCenter, NSRect, NSString};
use tauri::{App, Manager, WebviewWindow};

pub fn settle(app: &App) {
    let Some(window) = app.get_webview_window("main") else { return };
    let handle = window.clone();
    let _ = window.with_webview(move |webview| unsafe {
        let view: *mut AnyObject = webview.inner().cast();
        let scroller: *mut AnyObject = msg_send![view, scrollView];
        // iOS would lay the page out as if the notch and home bar weren't there,
        // and leave a gap. The page minds those itself.
        const NEVER: isize = 2;
        let _: () = msg_send![scroller, setContentInsetAdjustmentBehavior: NEVER];
        // The page never moves. Only lists inside it do.
        let _: () = msg_send![scroller, setBounces: false];
        let _: () = msg_send![scroller, setScrollEnabled: false];
        mind_keyboard(&*view, handle);
    });
}

/// The web view pushes the page up when the keyboard opens. It learns about that
/// from these notices, so it no longer gets them. The page is told how much is
/// covered instead, in --keyboard.
unsafe fn mind_keyboard(view: &AnyObject, window: WebviewWindow) {
    let center = NSNotificationCenter::defaultCenter();
    let show = ns_string!("UIKeyboardWillShowNotification");
    let change = ns_string!("UIKeyboardWillChangeFrameNotification");
    let hide = ns_string!("UIKeyboardWillHideNotification");
    for name in [show, change, hide, ns_string!("UIKeyboardDidChangeFrameNotification"), ns_string!("UIKeyboardDidShowNotification")] {
        center.removeObserver_name_object(view, Some(name), None);
    }
    let watch = |name: &NSString, open: bool| {
        let window = window.clone();
        let block = RcBlock::new(move |notice: NonNull<NSNotification>| {
            let height = if open { covered(notice.as_ref()) } else { 0.0 };
            let _ = window.eval(format!("document.documentElement.style.setProperty('--keyboard','{height}px')"));
        });
        // Never taken down: the window lives as long as the app.
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block));
    };
    watch(show, true);
    watch(hide, false);
}

fn covered(notice: &NSNotification) -> f64 {
    let Some(value) = notice.userInfo().and_then(|info| info.objectForKey(ns_string!("UIKeyboardFrameEndUserInfoKey"))) else {
        return 0.0;
    };
    let frame: NSRect = unsafe { msg_send![&*value, CGRectValue] };
    frame.size.height
}
