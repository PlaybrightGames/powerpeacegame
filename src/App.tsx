// 1. Change createBrowserRouter to createHashRouter
import { createHashRouter, RouterProvider } from "react-router-dom"; 
import Home from "./Home";
import Dashboard from "./dashboard/Dashboard";
import Login from "./login";
import AdminPanel from "./adminPanel/AdminPanel";
import BoardScreen from "./dashboard/shell/BoardScreen";
import AssetDemo from "./board/AssetDemo";
import PieceDemo from "./board/PieceDemo";
import HeroPlanetDemo from "./board/HeroPlanetDemo";
import BoardWorldDemo from "./board/BoardWorldDemo";
import BoardMock from "./board/BoardMock";

// 2. Update the function call here
const router = createHashRouter([
    { path: "/", element: <Home /> },
    { path: "/dashboard", element: <Dashboard /> },
    { path: "/login", element: <Login /> },
    { path: "/admin", element: <AdminPanel /> },
    // The 3D board is reachable TWO ways, one component either way:
    //   • this URL — the fullscreen, chrome-free shared screen (TV / projector);
    //   • the "Board" tab inside /dashboard — a player driving it from their own screen.
    // Both mount src/board/Board.tsx through src/dashboard/shell/BoardLayer.tsx; only the
    // surrounding chrome differs. See the seam note in src/dashboard/shell/shellModel.ts.
    { path: "/board", element: <BoardScreen /> },
    { path: "/asset-demo", element: <AssetDemo /> },
    { path: "/piece-demo", element: <PieceDemo /> },
    { path: "/planet-demo", element: <HeroPlanetDemo /> },
    { path: "/world-demo", element: <BoardWorldDemo /> },
    { path: "/board-mock", element: <BoardMock /> },
]);

export default function App() {
    return <RouterProvider router={router} />;
}