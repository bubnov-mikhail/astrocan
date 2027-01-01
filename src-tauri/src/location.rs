use serde::Serialize;
#[cfg(not(target_os = "macos"))]
use std::sync::mpsc::Sender;

#[derive(Clone, Serialize)]
pub struct LocationFix {
    pub latitude: f64,
    pub longitude: f64,
}

#[cfg(target_os = "macos")]
mod macos {
    use super::LocationFix;
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::{define_class, msg_send, DefinedClass, MainThreadOnly};
    use objc2_core_location::{
        CLAuthorizationStatus, CLLocation, CLLocationManager, CLLocationManagerDelegate,
    };
    use objc2_foundation::{MainThreadMarker, NSArray, NSError, NSObject, NSObjectProtocol};
    use std::cell::RefCell;
    use std::sync::mpsc::Sender;

    struct Pending {
        tx: Option<Sender<Result<LocationFix, String>>>,
        manager: Retained<CLLocationManager>,
        delegate: Retained<LocationDelegate>,
    }

    thread_local! {
        static PENDING: RefCell<Option<Pending>> = const { RefCell::new(None) };
    }

    struct DelegateState {
        tx: Sender<Result<LocationFix, String>>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = DelegateState]
        struct LocationDelegate;

        unsafe impl NSObjectProtocol for LocationDelegate {}

        unsafe impl CLLocationManagerDelegate for LocationDelegate {
            #[unsafe(method(locationManagerDidChangeAuthorization:))]
            fn authorization_changed(&self, manager: &CLLocationManager) {
                handle_authorization(manager, &self.ivars().tx);
            }

            #[unsafe(method(locationManager:didUpdateLocations:))]
            fn locations_updated(&self, _manager: &CLLocationManager, locations: &NSArray<CLLocation>) {
                let Some(location) = locations.lastObject() else {
                    finish(Err("Службы геолокации не вернули координаты".into()));
                    return;
                };
                let coordinate = unsafe { location.coordinate() };
                if unsafe { !coordinate.is_valid() } {
                    finish(Err("Службы геолокации вернули некорректные координаты".into()));
                    return;
                }
                finish(Ok(LocationFix {
                    latitude: coordinate.latitude,
                    longitude: coordinate.longitude,
                }));
            }

            #[unsafe(method(locationManager:didFailWithError:))]
            fn location_failed(&self, _manager: &CLLocationManager, error: &NSError) {
                let message = error.localizedDescription().to_string();
                finish(Err(if message.is_empty() {
                    "Не удалось получить координаты".into()
                } else {
                    message
                }));
            }
        }
    );

    impl LocationDelegate {
        fn new(mtm: MainThreadMarker, tx: Sender<Result<LocationFix, String>>) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(DelegateState { tx });
            unsafe { msg_send![super(this), init] }
        }
    }

    pub fn begin(tx: Sender<Result<LocationFix, String>>) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("Запрос координат должен идти из главного потока")?;
        if !unsafe { CLLocationManager::locationServicesEnabled_class() } {
            return Err("Службы геолокации выключены в настройках macOS".into());
        }

        let manager = unsafe { CLLocationManager::new() };
        let delegate = LocationDelegate::new(mtm, tx.clone());
        unsafe {
            manager.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }

        let status = unsafe { manager.authorizationStatus() };
        PENDING.with(|slot| {
            *slot.borrow_mut() = Some(Pending {
                tx: Some(tx.clone()),
                manager: manager.clone(),
                delegate,
            });
        });

        match status {
            CLAuthorizationStatus::NotDetermined => {
                unsafe { manager.requestWhenInUseAuthorization() };
                Ok(())
            }
            CLAuthorizationStatus::Denied | CLAuthorizationStatus::Restricted => {
                finish(Err(
                    "Доступ к координатам выключен. Разрешите Astrocan в Системных настройках → Конфиденциальность и безопасность → Службы геолокации.".into(),
                ));
                Ok(())
            }
            _ => {
                unsafe { manager.requestLocation() };
                Ok(())
            }
        }
    }

    fn handle_authorization(manager: &CLLocationManager, _tx: &Sender<Result<LocationFix, String>>) {
        let status = unsafe { manager.authorizationStatus() };
        match status {
            CLAuthorizationStatus::NotDetermined => {}
            CLAuthorizationStatus::Denied | CLAuthorizationStatus::Restricted => {
                finish(Err(
                    "Доступ к координатам выключен. Разрешите Astrocan в Системных настройках → Конфиденциальность и безопасность → Службы геолокации.".into(),
                ));
            }
            _ => unsafe { manager.requestLocation() },
        }
    }

    fn finish(result: Result<LocationFix, String>) {
        PENDING.with(|slot| {
            if let Some(mut pending) = slot.borrow_mut().take() {
                unsafe { pending.manager.stopUpdatingLocation() };
                if let Some(tx) = pending.tx.take() {
                    let _ = tx.send(result);
                }
                let _ = pending.delegate;
            }
        });
    }
}

#[cfg(target_os = "macos")]
pub use macos::begin;

#[cfg(not(target_os = "macos"))]
pub fn begin(tx: Sender<Result<LocationFix, String>>) -> Result<(), String> {
    let _ = tx.send(Err(
        "Автоматические координаты на этой системе недоступны. Укажите широту и долготу вручную."
            .into(),
    ));
    Ok(())
}
